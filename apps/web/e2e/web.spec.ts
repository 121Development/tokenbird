import { expect, test } from "@playwright/test";

const INPUT = "It is important to note that the team basically made a decision to delay the launch.";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("the page shows the For AI agents section without scripts", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "For AI agents" })).toBeVisible();
  await expect(page.getByRole("link", { name: "/llms.txt" })).toBeVisible();
  await ctx.close();
});

test("pasting text, then copying and downloading the result", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Or paste text").fill(INPUT);
  await page.getByRole("button", { name: "Shorten" }).click();
  const result = page.getByLabel("Shortened text");
  await expect(result).toHaveText("The team decided to delay the launch.");
  await expect(page.getByText(/16 words → 7 words, 56% shorter/)).toBeVisible();

  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("The team decided to delay the launch.");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download (.md)" }).click();
  const d = await download;
  expect(d.suggestedFilename()).toBe("text-short.md");
  const stream = await d.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  expect(Buffer.concat(chunks).toString()).toBe("The team decided to delay the launch.");

  await page.getByLabel("Show changes").check();
  await expect(page.locator("del").first()).toHaveText("It is important to note that");
  await page.getByLabel("Show original").check();
  await expect(page.getByLabel("Original text")).toContainText(INPUT);
});

test("dropping a file", async ({ page }) => {
  await page.goto("/");
  const dataTransfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["In order to win, we basically trained."], "notes.md", { type: "text/markdown" }));
    return dt;
  });
  await page.dispatchEvent(".drop", "drop", { dataTransfer });
  await expect(page.getByText("notes.md")).toBeVisible();
  await page.getByRole("button", { name: "Shorten" }).click();
  await expect(page.getByLabel("Shortened text")).toHaveText("To win, we trained.");
});

test("choosing a file by keyboard", async ({ page }) => {
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Choose a file/ }).focus();
  await page.keyboard.press("Enter");
  await (await chooser).setFiles({ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("It is basically done.") });
  await page.getByRole("button", { name: "Shorten" }).click();
  await expect(page.getByLabel("Shortened text")).toHaveText("It is done.");
});

test("pasting a link into the text box offers to fetch it", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Or paste text").fill("https://news.example.com/article");
  await page.getByRole("button", { name: "Fetch the page instead" }).click();
  await expect(page.getByLabel("Or paste a link")).toHaveValue("https://news.example.com/article");
  await page.getByRole("button", { name: "Shorten" }).click();
  await expect(page.getByLabel("Shortened text")).toContainText("The team decided to delay the launch because the testing had not been completed in time.");
  await expect(page.getByText(/Launch delayed/).first()).toBeVisible();
});

test("an error says what to do next", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Or paste a link").fill("http://localhost/admin");
  await page.getByRole("button", { name: "Shorten" }).click();
  await expect(page.getByRole("alert")).toContainText("Use a public web address");
});

test("extracted HTML is never inserted into the page", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Or paste text").fill('Hello <img src=x onerror="window.pwned=1"> <script>window.pwned=1</script> world');
  await page.getByRole("button", { name: "Shorten" }).click();
  await expect(page.getByLabel("Shortened text")).toContainText("Hello");
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  expect(await page.locator(".output img").count()).toBe(0);
});

test("the layout works on a phone", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 740 } });
  const page = await ctx.newPage();
  await page.goto("/");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await ctx.close();
});
