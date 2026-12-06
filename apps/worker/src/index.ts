import { createApp } from "./app.js";

export { DailyBudget } from "./budget-do.js";

const app = createApp();

export default { fetch: app.fetch } satisfies ExportedHandler<import("./env.js").Env>;
