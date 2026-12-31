import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

const html = readFileSync(resolve("apps/companion/index.html"), "utf8");

test("phone pocket roundtrip treats imported text as text", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.setContent(html);
  const hostile = '<img src=x onerror="window.attacked=true">';
  const pocket = {
    format: "900crm-pocket-v1",
    workspaceId: "workspace-1",
    contacts: [{ id: "contact-1", name: hostile, phone: "555" }],
    activities: [
      { title: hostile, contactId: "contact-1", dueDate: "2027-01-03" },
    ],
  };
  await page.locator("#file").setInputFiles({
    name: "pocket.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(pocket)),
  });
  await expect(page.locator("#contacts")).toContainText(hostile);
  await expect(page.locator("#contacts img")).toHaveCount(0);
  await expect(page.locator("#contacts")).toContainText("2027-01-03");
  expect(
    await page.evaluate(
      () => (window as unknown as { attacked?: boolean }).attacked,
    ),
  ).toBeUndefined();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.locator("#type").selectOption("visit");
  await page.locator("#title").fill("  Visit complete  ");
  await page.locator("#notes").fill(hostile);
  await page.getByRole("button", { name: "Add completed interaction" }).click();
  await page.getByRole("button", { name: "Show JSON to copy" }).click();
  const result = JSON.parse(await page.locator("#output").inputValue());
  expect(result).toMatchObject({
    format: "900crm-pocket-logs-v1",
    workspaceId: "workspace-1",
    logs: [
      {
        contactId: "contact-1",
        type: "visit",
        title: "Visit complete",
        notes: hostile,
      },
    ],
  });
  expect(result.logs[0].id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(new Date(result.logs[0].at).toISOString()).toBe(result.logs[0].at);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download return JSON" }).click();
  const download = await downloadPromise;
  expect(JSON.parse(readFileSync((await download.path())!, "utf8"))).toEqual(
    result,
  );
  await page.locator("summary").click();
  await page.locator("#paste").fill(JSON.stringify(pocket));
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Open pasted JSON" }).click();
  await expect(page.locator("#log-count")).toHaveText(
    "1 / 50 interactions added",
  );
});

test("CSP script hash matches the inline script, including with CRLF files", () => {
  for (const source of [html, html.replace(/\r?\n/g, "\r\n")]) {
    const normalized = source.replace(/\r\n?/g, "\n");
    const script = normalized.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeDefined();
    const hash = createHash("sha256").update(script!).digest("base64");
    expect(normalized).toContain(`script-src 'sha256-${hash}'`);
    expect(normalized).not.toContain("script-src 'unsafe-inline'");
  }
});

test("drafts, overlapping reads, controls and large valid fields", async ({
  page,
}) => {
  await page.setContent(html);
  const longId = "c".repeat(1200);
  const packet = (id: string, name: string) =>
    JSON.stringify({
      format: "900crm-pocket-v1",
      workspaceId: "ws",
      contacts: [{ id, name, phone: "" }],
      activities: [{ title: "x".repeat(1200), contactId: id, dueDate: null }],
    });
  await page.locator("summary").click();
  await page.locator("#paste").fill(packet(longId, "First"));
  await page.locator("#load-paste").click();
  await expect(page.locator("#contacts")).toContainText("x".repeat(1200));
  await page.locator("#title").fill("Unfinished draft");
  expect(
    await page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  ).toBe(true);
  await page.locator("#paste").fill(packet("second", "Second"));
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#load-paste").click();
  await expect(page.locator("#title")).toHaveValue("Unfinished draft");
  await expect(page.locator("#contacts")).toContainText("First");
  await page.locator("#notes").evaluate((el: HTMLTextAreaElement) => {
    el.value = "bad\u0001note";
  });
  await page
    .locator("#log-form")
    .evaluate((el: HTMLFormElement) => el.requestSubmit());
  await expect(page.locator("#log-count")).toHaveText(
    "0 / 50 interactions added",
  );
  await expect(page.locator("#status")).toHaveText(
    "Check the interaction details.",
  );
  await page.locator("#notes").fill("");
  await page.locator("#title").evaluate((el: HTMLInputElement) => {
    el.value = "bad\u0001title";
  });
  await page
    .locator("#log-form")
    .evaluate((el: HTMLFormElement) => el.requestSubmit());
  await expect(page.locator("#log-count")).toHaveText(
    "0 / 50 interactions added",
  );
  await page.locator("#title").fill("😀".repeat(120));
  await page.locator("#notes").fill("allowed\nnotes\ttext");
  await page
    .locator("#log-form")
    .evaluate((el: HTMLFormElement) => el.requestSubmit());
  await expect(page.locator("#log-count")).toHaveText(
    "1 / 50 interactions added",
  );

  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () {
      if (this.name === "slow.json") {
        return new Promise<string>((resolve) => {
          (window as unknown as { finishSlow: () => void }).finishSlow = () =>
            resolve(
              JSON.stringify({
                format: "900crm-pocket-v1",
                workspaceId: "ws",
                contacts: [{ id: "slow", name: "Slow", phone: "" }],
                activities: [],
              }),
            );
        });
      }
      return original.call(this);
    };
  });
  await page.locator("#file").setInputFiles({
    name: "slow.json",
    mimeType: "application/json",
    buffer: Buffer.from("{}"),
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#file").setInputFiles({
    name: "fast.json",
    mimeType: "application/json",
    buffer: Buffer.from(packet("fast", "Fast")),
  });
  await expect(page.locator("#contacts")).toContainText("Fast");
  await page.evaluate(() =>
    (window as unknown as { finishSlow: () => void }).finishSlow(),
  );
  await expect(page.locator("#contacts")).toContainText("Fast");
});
