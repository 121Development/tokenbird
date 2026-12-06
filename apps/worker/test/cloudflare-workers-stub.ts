// Node stand-in for the "cloudflare:workers" module, used only by unit tests.
export class DurableObject {
  constructor(public ctx: unknown, public env: unknown) {}
}
export class WorkerEntrypoint {
  constructor(public ctx: unknown, public env: unknown) {}
}
export const env = {};
export function waitUntil() {}
export class RpcTarget {}
export class WorkflowEntrypoint {
  constructor(public ctx: unknown, public env: unknown) {}
}
export const exports = {};
