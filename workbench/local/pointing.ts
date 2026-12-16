import { randomBytes } from "node:crypto";
import { toolResult } from "../server/output.ts";

type Target = {
  presentationId: string;
  objectId: string;
  title: string;
  region?: Record<string, number>;
  subject?: { objectId: string; version: number; rowKey?: string };
};
type Observation = {
  fingerprint: string;
  selection: Target[];
  revision: number;
};
type Ticket = {
  scope: string;
  claiming?: boolean;
  code: string;
  expires: number;
  grant?: { viewId: string; fingerprint: string; image?: string };
};
const refused = () => ({
  ...toolResult({
    message: "无法领取指认。请在当前对话重新请求，勿改读其他窗口。",
  }),
  isError: true,
});

export function pointingBroker(
  inspect: (viewId: string) => Promise<Observation | undefined>,
  now = Date.now,
) {
  const tickets = new Map<string, Ticket>();
  function prune() {
    for (const [key, t] of tickets) if (now() >= t.expires) tickets.delete(key);
  }
  function revoke(scope: string) {
    for (const [key, t] of tickets) if (t.scope === scope) tickets.delete(key);
  }
  function changed(viewId?: string) {
    for (const [key, t] of tickets)
      if (t.grant && (!viewId || t.grant.viewId === viewId))
        tickets.delete(key);
  }
  function pending() {
    prune();
    return Array.from(tickets.values(), (t) => ({
      code: t.code,
      approved: !!t.grant,
    }));
  }
  async function agent(scope: string, key: string) {
    prune();
    if (key === "request") {
      if (tickets.size >= 8) return refused();
      const secret = randomBytes(24).toString("hex");
      const code = randomBytes(4).toString("hex").toUpperCase();
      if (pending().some((t) => t.code === code)) return refused();
      tickets.set(secret, { scope, code, expires: now() + 120000 });
      return toolResult({
        code,
        claim: secret,
        message:
          "只向用户显示核对码。等用户在沙盘确认后，在原对话用 pointing=claim 的值领取一次。两分钟内有效。",
      });
    }
    const t = tickets.get(key);
    if (!t || t.claiming || t.scope !== scope) return refused();
    if (!t.grant) return toolResult({ pending: true, code: t.code });
    const grant = t.grant;
    // 核验期间保留撤销能力，拒绝并发领取。
    t.claiming = true;
    let state;
    try {
      state = await inspect(grant.viewId);
      if (
        tickets.get(key) !== t ||
        !state ||
        state.fingerprint !== grant.fingerprint ||
        now() >= t.expires
      )
        return refused();
    } finally {
      tickets.delete(key);
    }
    const { presentationId, objectId, region, subject } = state.selection[0];
    const result = toolResult({
      revision: state.revision,
      presentationId,
      objectId,
      region,
      subject,
      imageAttached: !!grant.image,
    });
    if (grant.image)
      result.content.push({
        type: "image",
        mimeType: "image/png",
        data: grant.image,
      });
    return result;
  }
  async function decide(input: {
    code: string;
    viewId: string;
    fingerprint: string;
    image?: string;
    reject?: boolean;
  }) {
    prune();
    const pair = [...tickets].find(([, t]) => t.code === input.code);
    const fail = () => {
      throw Error("请求或选区已变化，请重新核对。");
    };
    if (!pair) return fail();
    const [key, t] = pair;
    if (input.reject) {
      tickets.delete(key);
      return;
    }
    const { viewId, fingerprint, image } = input;
    if (
      t.grant ||
      typeof viewId !== "string" ||
      !viewId.startsWith("local-human")
    )
      return fail();
    const state = await inspect(viewId);
    prune();
    if (
      !state ||
      state.fingerprint !== fingerprint ||
      tickets.get(key) !== t ||
      t.grant
    )
      return fail();
    const target = state.selection[0];
    if (!target.region && !target.subject) return fail();
    if (
      image !== undefined &&
      (!target.region ||
        typeof image !== "string" ||
        image.length > 1500000 ||
        !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(image))
    )
      return fail();
    t.grant = { viewId, fingerprint, image };
  }
  return {
    agent,
    decide,
    pending,
    revoke,
    changed,
    prune,
    clear: () => tickets.clear(),
  };
}
