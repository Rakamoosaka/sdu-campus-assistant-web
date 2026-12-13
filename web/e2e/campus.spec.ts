import { test, expect, type Locator, type Page } from "@playwright/test";
import { features } from "../src/features";
async function login(page: Page, id = "240103049") {
  await page.goto("/");
  await page.getByLabel("SDU ID").fill(id);
  await page.getByPlaceholder("At least 8 characters").fill("Campus123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // Administrators land on Reports, everyone else on the map.
  await expect(
    page.getByRole("heading", { name: id === "240000002" ? "Reports" : "Where to?", exact: true }),
  ).toBeVisible();
}
/** Opens a page from the administrator's own menu. */
async function adminPage(page: Page, name: "Reports" | "Places" | "Announcements" | "Insights" | "Users") {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .click();
  await expect(page.getByRole("heading", { name, exact: true, level: 1 })).toBeVisible();
}
/** Opens a place picker, types the name and chooses the exact match. */
async function pickPlace(page: Page, trigger: Locator, name: string) {
  await trigger.click();
  await page.getByRole("combobox", { name: "Search places" }).fill(name);
  const exact = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s*[·—-]\s*Floor \d+$/, "")}$`);
  await page.locator(".place-option").filter({ has: page.locator("strong", { hasText: exact }) }).first().click();
  await expect(page.locator(".place-popover")).toHaveCount(0);
}

async function search(page: Page, name: string) {
  // Administrators start on their own pages, so open the map first.
  if (!(await page.getByRole("textbox", { name: "Search campus" }).isVisible()))
    await page.getByRole("link", { name: "Campus map", exact: true }).click();
  const back = page.getByRole("button", { name: "Back to places" });
  if (await back.isVisible()) await back.click();
  await page.getByRole("textbox", { name: "Search campus" }).fill(name);
  await page
    .locator(".location-list")
    .getByRole("button", { name: new RegExp(name) })
    .first()
    .click();
  await expect(page.locator(".location-details h3")).toHaveText(name);
}
/** Picks a day of next month and a time in the custom date picker. Returns the chosen date. */
async function pickDate(page: Page, label: string, day: number, time: string) {
  await page.getByRole("dialog").getByLabel(label).first().click();
  const picker = page.getByRole("dialog", { name: "Choose date and time" });
  const now = new Date(Date.now() + 5 * 3600000);
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, day));
  const title = date.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  if (!(await picker.getByText(title, { exact: true }).isVisible()))
    await picker.getByRole("button", { name: "Next month" }).click();
  await expect(picker.getByText(title, { exact: true })).toBeVisible();
  await picker
    .getByRole("button", {
      name: date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
      exact: true,
    })
    .click();
  await picker.getByRole("textbox", { name: "Time" }).fill(time);
  await picker.getByRole("textbox", { name: "Time" }).press("Enter");
  await expect(picker).toHaveCount(0);
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
test("login shows identity and avatar, survives reload and logs out", async ({
  page,
}) => {
  await login(page);
  await expect(page.locator(".identity-link")).toContainText("Yerassyl");
  await expect(page.locator(".identity-link .avatar")).toHaveText("Y");
  await page.reload();
  await expect(page.locator(".identity-link")).toContainText("Student");
  await page.getByRole("button", { name: "Your account", exact: true }).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Good to see you." }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Good to see you." }),
  ).toBeVisible();
});
test("guest can explore and route but cannot save", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await search(page, "D201");
  await expect(
    page.getByRole("button", { name: "Log in to save" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save place" })).toHaveCount(0);
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toContainText("floor 1 to floor 2");
});
test("D201 switches floor and route from entrance draws both floors", async ({
  page,
}) => {
  await login(page, "240103050");
  await search(page, "D201");
  await expect(
    page.locator(".floor-switch button").filter({ hasText: "Floor 2" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toContainText("Your route");
  const bar = page.getByRole("navigation", { name: "Route floors" });
  await expect(bar.getByRole("listitem")).toHaveCount(2);
  await bar.getByRole("button", { name: /^2 Floor 2/ }).click();
  await expect(
    page.locator('svg[aria-label="Schematic floor 2"] line'),
  ).not.toHaveCount(0);
});
test("route bar shows every floor and steps between them", async ({ page }) => {
  await login(page, "240103050");
  await search(page, "D201");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  const bar = page.getByRole("navigation", { name: "Route floors" });
  await expect(bar.getByRole("listitem")).toHaveCount(2);
  await expect(bar.locator('[aria-current="step"]')).toContainText(
    "Floor 1",
  );
  const floors = page.locator(".floor-switch button");
  await expect(floors.filter({ hasText: "Floor 2" })).toHaveAttribute(
    "data-route",
    "on",
  );
  await expect(floors.filter({ hasText: "Floor 3" })).toHaveAttribute(
    "data-route",
    "off",
  );
  await bar.getByRole("button", { name: "Next: floor 2" }).click();
  await expect(floors.filter({ hasText: "Floor 2" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page
    .getByRole("button", { name: "Arrive from floor 1. Show floor 1" })
    .click();
  await expect(floors.filter({ hasText: "Floor 1" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByRole("button", { name: /to floor 2\. Show floor 2/ }),
  ).toBeVisible();
});
test("saved accessibility preference changes cross-floor routing to a lift", async ({
  page,
}) => {
  await login(page, "240103051");
  await page.getByRole("button", { name: "Your account", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Your account" });
  await menu.getByRole("switch", { name: /Avoid stairs/ }).check();
  await expect(menu.getByRole("switch")).toBeEnabled();
  await page.reload();
  await page.getByRole("button", { name: "Your account", exact: true }).click();
  await expect(menu.getByRole("switch")).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await search(page, "D201");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toContainText("lift from floor 1 to floor 2");
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toContainText("stairs excluded");
});
test("five saved places persist and removal permits replacement", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Full name").fill("Browser Test Student");
  await page.getByLabel("SDU ID").fill("299888777");
  await page.getByPlaceholder("At least 8 characters").fill("Campus123!");
  await page.getByLabel("Confirm password").fill("Campus123!");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  for (const room of ["D101", "D102", "D103", "D104", "D201"]) {
    await search(page, room);
    await page.getByRole("button", { name: /Save place/ }).click();
    await expect(
      page.getByRole("button", { name: /Remove saved/ }),
    ).toBeVisible();
  }
  await search(page, "D202");
  await expect(page.getByRole("button", { name: /Save place/ })).toBeDisabled();
  await page.getByRole("link", { name: /Saved places/ }).click();
  await expect(page.locator(".place-card")).toHaveCount(5);
  await page
    .locator(".place-card")
    .first()
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(page.locator(".place-card")).toHaveCount(4);
  await page.reload();
  await expect(page.locator(".place-card")).toHaveCount(4);
  await page.getByRole("link", { name: "Campus map", exact: true }).click();
  await search(page, "D202");
  await page.getByRole("button", { name: /Save place/ }).click();
  await expect(
    page.getByRole("button", { name: /Remove saved/ }),
  ).toBeVisible();
});
test("administrator edits persist and public details reflect the database", async ({
  page,
}) => {
  await login(page, "240000002");
  await adminPage(page, "Places");
  await page
    .getByRole("textbox", { name: "Filter admin locations" })
    .fill("Library");
  await page
    .getByRole("row")
    .filter({ has: page.getByText("Library", { exact: true }) })
    .getByRole("button", { name: /Edit/ })
    .click();
  await page.getByLabel("Opening hours").fill("Sample: 09:00–17:00");
  await expect(page.getByLabel("X")).toHaveCount(0);
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Library saved." })).toBeVisible();
  await page.reload();
  await page
    .getByRole("textbox", { name: "Filter admin locations" })
    .fill("Library");
  await expect(
    page.getByRole("cell", { name: "Sample: 09:00–17:00" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Campus map", exact: true }).click();
  await search(page, "Library");
  await expect(page.locator(".detail-facts")).toContainText(
    "Sample: 09:00–17:00",
  );
});
test("mobile map keeps floor/zoom controls usable and identity visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await expect(page.locator(".compact-identity")).toContainText("Guest");
  await expect(
    page.getByRole("button", { name: "Zoom in", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await search(page, "D201");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  // The panel closes on a phone so the route and its floors are in view.
  await expect(
    page.getByRole("navigation", { name: "Route floors" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Next: floor 2" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Fit map", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toContainText("Your route");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
});

test("assistant recommends a service and resolves an actual ambiguous lift choice", async ({
  page,
}) => {
  await login(page, "240103053");
  await page.getByRole("link", { name: "Assistant", exact: true }).click();
  await page.getByRole("button", { name: "I feel sick" }).click();
  await expect(page.locator(".assistant-message").last()).toContainText(
    "Medical Point",
  );
  await page
    .getByRole("textbox", { name: "Ask the campus assistant" })
    .fill("directions to a lift");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".choice-list button").first()).toBeVisible();
  const choice = page.locator(".choice-list button").first();
  await choice.click();
  await expect(page.locator(".assistant-message").last()).toContainText(
    "Selected",
  );
  await page.locator(".assistant-message").last().getByRole("button").click();
  await expect(page.locator(".location-details h3")).toContainText("lift");
});

// A made-up schedule laid out like the SDU portal's printed page.
function portalSchedule() {
  const cells: Record<string, string> = {
    "Mo 08:30": "INF 304 [04-P]|F202",
    "Tu 09:30": "INF 376 [03-N]|I 202",
    "Tu 10:30": "INF 376 [03-N]|I 202",
    "Th 09:30": "MDE 162 [05-P]|G104",
    "Sa 10:30": "CSS 280 [02-N]|VR 74",
    "Fr 11:30": "INF 321 [01-N]|D120",
  };
  const days = ["Mo", "Tu", "We", "Th", "Fr", "Sa"];
  const rows = ["08", "09", "10", "11"].map((hour) => {
    const end = String(Number(hour) + 1).padStart(2, "0");
    return `<tr><th>${hour}:30<br><small>${end}:20</small></th>${days
      .map((day) => {
        const [course, room] = (cells[`${day} ${hour}:30`] ?? "").split("|");
        return `<td>${course ? `<b>${course}</b><br><span>: ${room}</span>` : ""}</td>`;
      })
      .join("")}</tr>`;
  });
  return `<style>body{font:16px Arial;margin:10px}table{border-collapse:collapse}
    th,td{border:1px solid #f0d070;min-width:150px;height:78px;text-align:center}</style>
    <b>2026-2027 1 term</b><table><tr><th>Day/Hour</th>${days.map((d) => `<th>${d}</th>`).join("")}</tr>${rows.join("")}</table>`;
}
const courses = (page: Page) =>
  page
    .locator(".review-row")
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.querySelectorAll("input,select")].map((e) => (e as HTMLInputElement).value).join(" "),
      ),
    );
test("a portal PDF becomes a weekly timetable with directions", async ({ page, context }) => {
  const source = await context.newPage();
  await source.setContent(portalSchedule());
  const pdf = await source.pdf({ landscape: true });
  await source.close();
  await login(page, "240103052");
  await page.getByRole("link", { name: "Timetable", exact: true }).click();
  await page.getByRole("button", { name: "Upload schedule" }).click();
  await page.getByLabel("Schedule file").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
  await expect(page.getByRole("alert")).toContainText("can't be opened");
  await page.getByLabel("Schedule file").setInputFiles({ name: "Schedule.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByRole("heading", { name: "Check your classes" })).toBeVisible();
  expect(await courses(page)).toEqual([
    "08:30 09:20 INF 304 practice F202",
    "09:30 11:20 INF 376 lecture I 202",
    "09:30 10:20 MDE 162 practice G104",
    "11:30 12:20 INF 321 lecture D120",
    "10:30 11:20 CSS 280 lecture VR 74",
  ]);
  await expect(page.locator(".review-row.doubtful")).toHaveCount(0);
  await page.getByLabel("MDE 162 room").fill("G103");
  await page.getByRole("button", { name: "Save timetable" }).click();
  await expect(page.getByRole("status")).toContainText("5 classes a week");
  await page.reload();
  await expect(page.locator(".week-class")).toHaveCount(5);
  await expect(page.getByText("2026-2027 1 term")).toBeVisible();

  await page.getByRole("button", { name: /^CSS 280, (lecture, |practice, )?Saturday/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Online · VR 74");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Get directions" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^INF 321, (lecture, |practice, )?Friday/ }).click();
  await expect(page.getByRole("dialog")).toContainText("not on the map yet");
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".week-class")).toHaveCount(4);

  await page.getByRole("button", { name: "Add class" }).click();
  await page.getByLabel("Course", { exact: true }).fill("ENG 101");
  await page.locator("select[name=weekday]").selectOption({ label: "Thursday" });
  await page.getByLabel("Starts").fill("10:00");
  await page.getByLabel("Ends").fill("11:20");
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("Overlaps MDE 162");
  await page.getByLabel("Starts").fill("11:30");
  await page.getByLabel("Ends").fill("12:20");
  await page.getByLabel("Room").fill("I 301");
  await page.getByRole("button", { name: "Save class" }).click();
  // Directions start from the class before it that day.
  await page.getByRole("button", { name: /^ENG 101, (lecture, |practice, )?Thursday/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Get directions" }).click();
  const bar = page.getByRole("navigation", { name: "Route floors" });
  await expect(bar).toContainText("From G103");
  await expect(bar).toContainText("To I301");
});
test("a scanned schedule PDF is read on the device without outside requests", async ({ page, browser }) => {
  test.setTimeout(90000);
  const source = await browser.newPage({ deviceScaleFactor: 2 });
  await source.setContent(portalSchedule());
  const picture = await source.locator("body").screenshot();
  // A PDF with only a picture of the table in it, like a scan: no text to read, so it goes through OCR.
  await source.setContent(
    `<style>@page{size:A4 landscape;margin:0}body{margin:0}img{width:100%}</style><img src="data:image/png;base64,${picture.toString("base64")}">`,
  );
  const scan = await source.pdf({ landscape: true, format: "A4", printBackground: true });
  await source.close();
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(request.url())) outside.push(request.url());
  });
  await login(page, "240103053");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/schedule");
  await page.getByRole("button", { name: "Upload schedule" }).click();
  // Pictures are refused: only PDFs are accepted.
  await page.getByLabel("Schedule file").setInputFiles({ name: "schedule.png", mimeType: "image/png", buffer: picture });
  await expect(page.getByText("Only PDF files are accepted")).toBeVisible();
  await page.getByLabel("Schedule file").setInputFiles({ name: "schedule.pdf", mimeType: "application/pdf", buffer: scan });
  await expect(page.getByRole("heading", { name: "Check your classes" })).toBeVisible({ timeout: 60000 });
  const found = await courses(page);
  expect(found).toHaveLength(5);
  expect(found[0]).toMatch(/^08:30 09:20 INF 304 /);
  expect(found[1]).toMatch(/^09:30 11:20 INF 376 /);
  await page.getByRole("button", { name: "Save timetable" }).click();
  await page.getByRole("button", { name: "Tuesday", exact: true }).click();
  await expect(page.locator(".day-class")).toContainText("INF 376");
  expect(outside).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("AI conversation ID is carried into follow-ups and new chat resets it", async ({
  page,
}) => {
  await login(page);
  await page.route("**/api/assistant/status", (route) =>
    route.fulfill({
      json: {
        configured: true,
        engine: "openrouter",
        model: "deepseek/deepseek-v4-flash-0731",
      },
    }),
  );
  const received: Record<string, unknown>[] = [];
  await page.route("**/api/assistant/query", async (route) => {
    received.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        answer: "Library hours are not confirmed.",
        location: null,
        choices: [],
        needs_clarification: false,
        engine: "openrouter",
        model: "deepseek/deepseek-v4-flash-0731",
        conversation_id: "browser-conversation",
      },
    });
  });
  await page.getByRole("link", { name: "Assistant", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Ask the campus assistant" })
    .fill("Find somewhere quiet");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(1);
  await expect(page.locator(".answer-source")).toContainText("DeepSeek");
  await page
    .getByRole("textbox", { name: "Ask the campus assistant" })
    .fill("When does it close?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(2);
  expect(received[1].conversation_id).toBe("browser-conversation");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Ask the campus assistant" })
    .fill("Library");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(1);
  expect(received[2].conversation_id).toBeUndefined();
});

test("saved chats survive a refresh and reopen from Recent chats", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("link", { name: "Assistant", exact: true }).click();
  // No chats yet: the chat keeps the full width, with no empty list beside it.
  await expect(page.getByRole("navigation", { name: "Recent chats" })).toHaveCount(0);
  const box = page.getByRole("textbox", { name: "Ask the campus assistant" });
  await box.fill("Where is the library?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(1);
  await expect(page).toHaveURL(/[?&]chat=/);
  await page.reload();
  await expect(page.locator(".user-message")).toHaveText(["Where is the library?"]);
  await expect(page.locator(".assistant-message").first()).toContainText("Library");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(0);
  const history = page.getByRole("navigation", { name: "Recent chats" });
  await history.locator(".chat-history-open", { hasText: "Where is the library?" }).click();
  await expect(page.locator(".user-message")).toHaveText(["Where is the library?"]);
  await history.getByRole("button", { name: "Delete chat: Where is the library?" }).click();
  await expect(history).toHaveCount(0);
  await expect(page.locator(".assistant-message")).toHaveCount(0);
});

test("assistant route handoff opens real server-generated segments on map", async ({
  page,
  request,
}) => {
  await login(page);
  const places = await (await request.get("/api/locations")).json();
  const target = places.find((p: { name: string }) => p.name === "D201");
  const actualRoute = await (
    await request.get(`/api/routes?start=1&destination=${target.id}`)
  ).json();
  expect(actualRoute.status).toBe("schematic_draft");
  await page.route("**/api/assistant/query", (route) =>
    route.fulfill({
      json: {
        answer: "This schematic route starts at Main Entrance.",
        location: target,
        route: actualRoute,
        choices: [],
        needs_clarification: false,
        engine: "openrouter",
        conversation_id: "route-conversation",
      },
    }),
  );
  await page.getByRole("link", { name: "Assistant", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Ask the campus assistant" })
    .fill("Route from entrance to D201");
  await page.getByRole("button", { name: "Send question" }).click();
  await page.getByRole("button", { name: "Open route on map" }).click();
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toContainText("floor 1 to floor 2");
  await expect(
    page.locator('svg[aria-label="Schematic floor 1"] line'),
  ).not.toHaveCount(0);
});

test("all newly connected services draw routes in both directions", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  const response = await page.request.get("/api/campus-map");
  const map = await response.json();
  const names = [
    "Canteen",
    "Food / drinks point",
    "Red Canteen",
    "Mini Red Hall",
    "Table Tennis Zone",
    "Print & Stationery",
    "Entrance near Block G",
  ];
  const firstName = map.places.find((p: { id: number }) => p.id === 1).name;
  for (const name of names) {
    await search(page, name);
    await pickPlace(page, page.getByRole("button", { name: "Route start" }), firstName);
    await page.getByRole("button", { name: "Find route", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Route directions" }),
    ).toContainText("Your route");
    await expect(page.locator(".route-line")).not.toHaveCount(0);
    const target = map.places.find((p: { name: string }) => p.name === name);
    await search(page, map.places.find((p: { id: number }) => p.id === 1).name);
    await pickPlace(page, page.getByRole("button", { name: "Route start" }), target.name);
    await page.getByRole("button", { name: "Find route", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Route directions" }),
    ).toContainText(`Start at ${name}`);
  }
});

test("unmapped places cannot start a route and changing destination clears it", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await search(page, "D201");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toBeVisible();
  await search(page, "Technopark");
  await expect(
    page.getByRole("region", { name: "Route directions" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Find route", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Route start" }).click();
  await page.getByRole("combobox", { name: "Search places" }).fill("Technopark");
  await expect(page.locator(".place-option")).toHaveCount(0);
});

test("a shared room opens for a new mobile visitor and an invalid link offers search", async ({
  page,
  browser,
  context,
  baseURL,
}) => {
  await login(page);
  await search(page, "D201");
  await page.getByRole("button", { name: "Share destination" }).click();
  const url = await page.getByLabel("Destination link").inputValue();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  const visitor = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  try {
    await visitor.goto(url);
    await expect(
      visitor.getByRole("button", { name: "Floor 2", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await visitor.getByRole("button", { name: /D201.*View details/ }).click();
    await expect(visitor.locator(".location-details h3")).toHaveText("D201");

    await visitor.goto(new URL("/map?place=bad-id", baseURL).href);
    await expect(visitor.getByRole("alert")).toContainText(
      "This destination is unavailable",
    );
    await visitor
      .getByRole("button", { name: "Search campus", exact: true })
      .click();
    await expect(
      visitor.getByRole("textbox", { name: "Search campus" }),
    ).toBeFocused();
  } finally {
    await visitor.close();
  }
});

test("offline map survives a failed update and reopens a shared room without a network", async ({
  page,
  context,
  baseURL,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await search(page, "D201");
  await page.getByRole("button", { name: "Share destination" }).click();
  const url = await page.getByLabel("Destination link").inputValue();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("button", { name: "Offline map" }).click();
  const dialog = page.getByRole("dialog", { name: "Offline map" });
  await page.route("**/api/campus-map", () => {});
  const request = page.waitForRequest("**/api/campus-map");
  await dialog.getByRole("button", { name: "Download campus map" }).click();
  await request;
  await dialog.getByRole("button", { name: "Cancel download" }).click();
  await expect(
    dialog.getByRole("button", { name: "Download campus map" }),
  ).toBeEnabled();
  await expect(dialog.getByText("Ready offline", { exact: true })).toHaveCount(
    0,
  );
  await page.unroute("**/api/campus-map");
  await dialog.getByRole("button", { name: "Download campus map" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Ready offline");
  await page.route("**/api/campus-map", (route) => route.abort());
  await dialog.getByRole("button", { name: "Update download" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Cannot reach");
  await expect(
    dialog.getByText("Ready offline", { exact: true }),
  ).toBeVisible();
  await page.unroute("**/api/campus-map");

  await page.close();
  await context.setOffline(true);
  const offlinePage = await context.newPage();
  await offlinePage.goto(url);
  await expect(offlinePage.getByRole("status")).toContainText(
    "Offline · Using map saved",
  );
  await expect(offlinePage.locator(".location-details h3")).toHaveText("D201");
  await expect(
    offlinePage.getByRole("button", { name: "Floor 2", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    offlinePage.getByRole("button", { name: "Find route" }),
  ).toBeDisabled();
  // Offline there is only the map, so the menu is hidden.
  await expect(
    offlinePage.getByRole("navigation", { name: "Main navigation" }),
  ).toBeHidden();
  await context.setOffline(false);
  await expect(
    offlinePage.getByRole("button", { name: "Find route" }),
  ).toBeEnabled();
  await expect(offlinePage.locator(".location-details h3")).toHaveText("D201");
  await context.setOffline(true);
  await expect(
    offlinePage.getByRole("button", { name: "Find route" }),
  ).toBeDisabled();
  const searchBox = offlinePage.getByRole("textbox", { name: "Search campus" });
  for (const [query, expected] of [
    ["d 201", "D201"],
    ["printer", "Print & Stationery"],
    ["libary", "Library"],
  ]) {
    await searchBox.fill(query);
    await expect(
      offlinePage.locator(".location-list button").first(),
    ).toContainText(expected);
  }

  await offlinePage.goto(new URL("/map?place=999999999", baseURL).href);
  await expect(offlinePage.getByRole("alert")).toContainText(
    "isn’t in your saved map",
  );
  await offlinePage.getByRole("button", { name: "Offline map" }).click();
  const offlineDialog = offlinePage.getByRole("dialog", {
    name: "Offline map",
  });
  await offlineDialog.getByRole("button", { name: "Remove download" }).click();
  await offlineDialog.getByRole("button", { name: "Remove download" }).click();
  await expect(
    offlinePage.getByRole("heading", {
      name: "No offline map is saved on this device",
    }),
  ).toBeVisible();
  await offlinePage.reload();
  await expect(
    offlinePage.getByRole("heading", {
      name: "No offline map is saved on this device",
    }),
  ).toBeVisible();
});

async function logout(page: Page) {
  await page.getByRole("button", { name: "Your account", exact: true }).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Good to see you." }),
  ).toBeVisible();
}
test("guest saves a step-free preference and sees why no step-free route exists", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await search(page, "D201");
  await page.getByRole("switch", { name: /Avoid stairs/ }).check();
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  const directions = page.getByRole("region", { name: "Route directions" });
  await expect(directions).toContainText("lift from floor 1 to floor 2");
  await expect(directions).toContainText("Step-free access at D201 is not verified");
  await search(page, "Canteen — Floor 3");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await expect(directions).toContainText("lift from floor 1 to floor 3");
  await search(page, "Main corridor staircase 8");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await expect(directions).toContainText("A staircase cannot be a step-free endpoint");
  await page.getByRole("button", { name: "Your account", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Your account" }).getByRole("switch"),
  ).toBeChecked();
});
test("blocked path report is tracked and resolved by an administrator", async ({
  page,
}) => {
  await login(page);
  await search(page, "D201");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await page.getByRole("button", { name: "Report a problem" }).click();
  await expect(
    page.getByRole("radio", { name: /blocked/ }),
  ).toBeChecked();
  await page.getByLabel("Where exactly?").selectOption({ index: 3 });
  await page
    .getByLabel("What did you see?")
    .fill("Browser test: corridor closed for repairs");
  await page.getByRole("button", { name: "Submit report" }).click();
  await expect(page.getByRole("status").filter({ hasText: "received" })).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "My reports" })
    .click();
  const mine = page
    .locator(".report-card")
    .filter({ hasText: "corridor closed for repairs" });
  await expect(mine).toContainText("Received");
  await logout(page);

  await login(page, "240000002");
  await adminPage(page, "Reports");
  const row = page
    .locator(".admin-report")
    .filter({ hasText: "corridor closed for repairs" });
  // One form says which routes avoid it, for how long, and what the reporter is told.
  await row.getByRole("button", { name: "Close path…" }).click();
  await expect(row.getByLabel("Message to the reporter")).toHaveValue(
    "This path is now closed, and routes go around it. Thanks for reporting it!",
  );
  await row.getByRole("button", { name: "Close path", exact: true }).click();
  await expect(page.getByText(/Path closed\. Routes now go around it/)).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole("tab", { name: /^Done/ }).click();
  await expect(row).toContainText("Resolved");
  await page.getByRole("tab", { name: /^Closed paths/ }).click();
  const closed = page.locator(".closed-path-card");
  await expect(closed).toHaveCount(1);
  // The map highlights the path, then Back returns to the same tab.
  await closed.getByRole("button", { name: "Show on map" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Reported path:" })).toBeVisible();
  await expect(page.locator(".shown-path")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/reports\?tab=closed$/);
  await closed.getByRole("button", { name: "Reopen now" }).click();
  await expect(closed).toHaveCount(0);
  await logout(page);

  await login(page);
  await expect(
    page.getByRole("link", { name: /My reports/ }).locator(".nav-badge-new"),
  ).toHaveText("1");
  await page.getByRole("link", { name: /My reports/ }).click();
  await expect(mine).toContainText("Resolved");
  await expect(mine).toContainText("New update");
  await expect(mine).toContainText("This path is now closed, and routes go around it.");
  await expect(page.locator(".nav-badge-new")).toHaveCount(0);
});
test("administrator publishes an announcement and readers see it once as new", async ({
  page,
  browser,
}) => {
  test.skip(!features.announcements, "Announcements are switched off in features.ts");
  await login(page, "240000002");
  await page.goto("/announcements");
  await expect(page.getByText("No announcements right now")).toBeVisible();
  await page.getByRole("link", { name: "Write one" }).click();
  await page.getByRole("button", { name: "New announcement" }).click();
  const form = page.locator(".dialog-content");
  // Problems are explained next to the field, which gets the focus.
  await form.getByRole("button", { name: "Publish" }).click();
  await expect(form).toContainText("Add a title.");
  await expect(form.getByLabel("Title")).toBeFocused();
  await form.getByLabel("Title").fill("Browser test: Library quiet floor");
  await form.getByLabel("Message").fill("Silent study only this week.\nSee https://sdu.edu.kz/library.");
  await pickPlace(page, form.getByLabel("Place (optional)", { exact: true }), "Library");
  await form.getByRole("radio", { name: /^Service change/ }).check();
  await expect(form).toContainText("doesn't change routes");
  await form.getByLabel("Pin to the top").check();
  // Closing by mistake asks first and keeps what was written.
  await page.keyboard.press("Escape");
  await form.getByRole("button", { name: "Keep editing" }).click();
  await expect(form.getByLabel("Title")).toHaveValue("Browser test: Library quiet floor");
  await form.getByRole("button", { name: "Preview" }).click();
  await expect(form.locator(".news-card")).toContainText("Show Library on the map");
  await form.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status")).toContainText("Announcement published.");
  const row = page.locator(".admin-report").filter({ hasText: "Library quiet floor" });
  await expect(row).toContainText("Showing");

  const reader = await (await browser.newContext()).newPage();
  await login(reader, "240103051");
  const link = reader.getByRole("link", { name: /^Announcements/ });
  await expect(link.locator(".nav-badge-new")).toHaveText("1");
  await expect(reader.getByRole("button", { name: "Library, Floor 1, 1 announcement" })).toBeVisible();
  await search(reader, "Library");
  await expect(
    reader.getByRole("region", { name: "Announcements for this place" }),
  ).toContainText("Silent study only this week.");
  await link.click();
  const card = reader.locator(".news-card").filter({ hasText: "Library quiet floor" });
  await expect(card).toContainText("New");
  await expect(card).toContainText("Pinned");
  await expect(card.getByRole("link")).toHaveAttribute("href", "https://sdu.edu.kz/library");
  await expect(link.locator(".nav-badge-new")).toHaveCount(0);
  await reader.reload();
  await expect(card).toBeVisible();
  await expect(card.getByText("New", { exact: true })).toHaveCount(0);
  await reader.getByRole("button", { name: /^Events/ }).click();
  await expect(reader.getByText("No events right now.")).toBeVisible();
  await reader.getByRole("button", { name: /^All/ }).click();
  await card.getByRole("button", { name: "Show Library on the map" }).click();
  await expect(reader.locator(".location-details h3")).toHaveText("Library");
  await reader.setViewportSize({ width: 375, height: 812 });
  await reader.goto("/updates");
  await expect(reader).toHaveURL(/\/announcements$/);
  expect(
    await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);

  await row.getByRole("button", { name: "End now" }).click();
  await expect(row).toHaveCount(0);
  await reader.reload();
  await expect(reader.getByText("No announcements right now")).toBeVisible();
  await page.getByRole("button", { name: /^Ended/ }).click();
  await row.getByRole("button", { name: "Show again" }).click();
  await expect(row).toContainText("Showing");
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  await row.getByRole("button", { name: "Delete permanently" }).click();
  await expect(row).toHaveCount(0);
});
test("an event shows its time and a later post waits in Scheduled", async ({ page }) => {
  test.skip(!features.announcements, "Announcements are switched off in features.ts");
  await login(page, "240000002");
  await adminPage(page, "Announcements");
  await page.getByRole("button", { name: "New announcement" }).click();
  const form = page.getByRole("dialog");
  await form.getByRole("radio", { name: /^Event/ }).check();
  await form.getByLabel("Title").fill("Browser test: career fair");
  await form.getByLabel("Message").fill("Meet employers.");
  await form.getByRole("button", { name: "Publish" }).click();
  await expect(form).toContainText("Choose when the event starts.");
  await expect(form.getByLabel("Event starts")).toBeFocused();
  const day = await pickDate(page, "Event starts", 14, "11");
  await expect(form).not.toContainText("Choose when the event starts.");
  await pickDate(page, "Event ends", 14, "1300");
  // Moving the start past the end is caught when publishing.
  await pickDate(page, "Event starts", 15, "11");
  await form.getByRole("button", { name: "Publish" }).click();
  await expect(form).toContainText("The event must end after it starts.");
  await pickDate(page, "Event starts", 14, "11.00");
  await form.getByLabel("Start showing later").check();
  await form.getByRole("button", { name: "Schedule" }).click();
  await expect(form).toContainText("Choose when to start showing it.");
  // The calendar works from the keyboard: tomorrow, then Done.
  await form.getByLabel("Show from").press("Enter");
  const picker = page.getByRole("dialog", { name: "Choose date and time" });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(form.getByLabel("Show from")).toContainText("09:00");
  await form.getByRole("button", { name: "Schedule" }).click();
  const row = page.locator(".admin-report").filter({ hasText: "career fair" });
  await expect(row).toContainText("Scheduled");
  await expect(row).toContainText(`${day}, 11:00–13:00`);
  await row.getByRole("button", { name: "Publish now" }).click();
  await expect(row).toContainText("until the event is over");
  await row.getByRole("button", { name: "Edit" }).click();
  await expect(form.getByLabel("Event starts")).toContainText("11:00");
  await page.keyboard.press("Escape");
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  await row.getByRole("button", { name: "Delete permanently" }).click();
  await expect(row).toHaveCount(0);
});
test("guest reports a blocked corridor near a place without planning a route", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await search(page, "Main Entrance");
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByText("A corridor, staircase or lift is blocked").click();
  const where = page.getByLabel("Where exactly?");
  await expect(where.locator("optgroup")).toHaveAttribute(
    "label",
    "Around Main Entrance",
  );
  await expect(page.locator('.path-preview line[stroke="#dc2626"]')).toHaveCount(0);
  await page.locator(".path-preview g").first().click();
  await expect(page.locator('.path-preview line[stroke="#dc2626"]')).toHaveCount(1);
  await expect(where).not.toHaveValue("");
  await where.selectOption({ label: "Floor 1 corridor between Main Entrance and Cloakroom" });
  await page.getByLabel("What did you see?").fill("Browser test: boxes block the corridor");
  await page.getByRole("button", { name: "Submit report" }).click();
  await expect(page.getByRole("status").filter({ hasText: "received" })).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "My reports" })
    .click();
  await expect(
    page.locator(".report-card").filter({ hasText: "boxes block the corridor" }),
  ).toContainText("Floor 1 corridor between Main Entrance and Cloakroom");
});
test("old profile address opens My reports and the guest account menu offers sign-in", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/reports$/);
  await expect(
    page.getByRole("heading", { name: "My reports" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Your account", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Your account" });
  await expect(menu).toContainText("Guest");
  await menu.getByRole("button", { name: "Log in or create an account" }).click();
  await expect(
    page.getByRole("heading", { name: "Good to see you." }),
  ).toBeVisible();
});
test("administrator fixes a reported location in one step; reporter can withdraw", async ({
  page,
}) => {
  await login(page, "240103050");
  await search(page, "Library");
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page
    .getByLabel("What's wrong?")
    .fill("Browser test: open until 22:00 now");
  await page.getByRole("button", { name: "Submit report" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByLabel("What's wrong?").fill("Browser test: sent by mistake");
  await page.getByRole("button", { name: "Submit report" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "My reports" }).click();
  const mistake = page
    .locator(".report-card")
    .filter({ hasText: "sent by mistake" });
  await mistake.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Withdraw report" }).click();
  await mistake.getByRole("button", { name: "Withdraw", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Report withdrawn" })).toBeVisible();
  // Withdrawn reports leave the default view and sit under their own filter.
  await expect(mistake).toHaveCount(0);
  await page
    .getByRole("group", { name: "Filter your reports" })
    .getByRole("button", { name: /^Withdrawn/ })
    .click();
  await expect(mistake).toContainText("Withdrawn");
  await logout(page);

  await login(page, "240000002");
  await adminPage(page, "Reports");
  const row = page
    .locator(".admin-report")
    .filter({ hasText: "open until 22:00 now" });
  await row.getByRole("button", { name: /Fix the details/ }).click();
  await expect(page.getByRole("dialog")).toContainText("open until 22:00 now");
  await page.getByLabel("Opening hours").fill("Sample: 08:00–22:00");
  await page.getByRole("button", { name: "Save and resolve report" }).click();
  await expect(page.getByText(/Details saved\. The report is resolved/)).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole("tab", { name: /^Done/ }).click();
  await expect(
    page.locator(".admin-report").filter({ hasText: "sent by mistake" }),
  ).toContainText("The reporter withdrew this report.");
  await logout(page);

  await login(page, "240103050");
  await page.getByRole("link", { name: /My reports/ }).click();
  const fixed = page
    .locator(".report-card")
    .filter({ hasText: "open until 22:00 now" });
  await expect(fixed).toContainText("Resolved");
  await expect(fixed).toContainText("We updated the details for Library");
  await page.getByRole("link", { name: "Campus map", exact: true }).click();
  await search(page, "Library");
  await expect(page.locator(".detail-facts")).toContainText("Sample: 08:00–22:00");
});
test("switched-off sections are hidden everywhere", async ({ page }) => {
  test.skip(features.announcements, "Announcements are on");
  await login(page, "240000002");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Announcements" })).toHaveCount(0);
  for (const path of ["/announcements", "/updates"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/map$/);
  }
  await adminPage(page, "Places");
  await expect(
    page.getByRole("button", { name: "Announcements", exact: true }),
  ).toHaveCount(0);
});
test("same-place reports share one card and are declined together", async ({
  page,
}) => {
  for (const who of ["240103051", "240103052"]) {
    await login(page, who);
    await search(page, "Medical Point");
    await page.getByRole("button", { name: "Report a problem" }).click();
    await page.getByLabel("What's wrong?").fill(`Browser test: moved upstairs (${who})`);
    await page.getByRole("button", { name: "Submit report" }).click();
    await expect(page.getByRole("status").filter({ hasText: "received" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await logout(page);
  }
  await login(page, "240000002");
  await adminPage(page, "Reports");
  const card = page.locator(".problem-card").filter({ hasText: "moved upstairs" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("people reported this");
  for (const who of ["240103051", "240103052"]) await expect(card).toContainText(who);
  // What the app shows now sits next to what people said.
  await expect(card.getByRole("definition").first()).toBeVisible();
  // A reply goes to everyone and keeps the problem in To do.
  await card.getByRole("button", { name: "Reply" }).click();
  await card.getByLabel(/^Message to all \d+ reporters/).fill("Thanks, we're checking.");
  await card.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText(/Reply sent to all \d+ reporters/)).toBeVisible();
  await expect(card.getByText("You replied:")).toHaveCount(2);
  await expect(card).toContainText("Replied");
  await card.getByRole("button", { name: "Decline" }).click();
  await card
    .getByLabel(/^Message to all \d+ reporters/)
    .fill("We checked: it is still on the first floor.");
  await card.getByRole("button", { name: "Decline", exact: true }).click();
  await expect(page.getByText(/reporters were told why/)).toBeVisible();
  await expect(card).toHaveCount(0);
  // Done can be narrowed by status and type, and the address keeps the choice.
  await page.getByRole("tab", { name: /^Done/ }).click();
  await page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name: /^Declined/ }).click();
  const declined = page.locator(".admin-report").filter({ hasText: "moved upstairs" });
  await expect(declined).toHaveCount(2);
  await page.getByRole("group", { name: "Filter by type" }).getByRole("button", { name: /^Paths/ }).click();
  await expect(page).toHaveURL(/tab=done&status=rejected&kind=path$/);
  await page.reload();
  await expect(page.getByText("Nothing matches these filters")).toBeVisible();
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(declined).toHaveCount(2);
  await expect(page).toHaveURL(/\?tab=done$/);
  await logout(page);

  await login(page, "240103052");
  await page.getByRole("link", { name: /My reports/ }).click();
  const mine = page.locator(".report-card").filter({ hasText: "moved upstairs" });
  await expect(mine).toContainText("Not changed");
  await expect(mine).toContainText("still on the first floor");
});
test("Block H east wing and the Bochkas are mapped by room", async ({ page }) => {
  await login(page, "240103050");
  await search(page, "H01");
  const floor0 = page.locator(".floor-switch button").filter({ hasText: "Floor 0" });
  await expect(floor0).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  const bar = page.getByRole("navigation", { name: "Route floors" });
  await expect(bar.getByRole("listitem")).toHaveCount(2);
  await bar.getByRole("button", { name: "Next: floor 0" }).click();
  await expect(floor0).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Back to places" }).click();
  await page.getByRole("textbox", { name: "Search campus" }).fill("C1");
  await expect(page.locator(".location-list button").first()).toContainText("D113/C1");
});
test("an announcement picture is checked, shrunk, shown and can be enlarged", async ({ page }) => {
  test.skip(!features.announcements, "Announcements are switched off in features.ts");
  await login(page, "240000002");
  await adminPage(page, "Announcements");
  await page.getByRole("button", { name: "New announcement" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill("Browser test: picture");
  await form.getByLabel("Message").fill("With a picture.");
  const file = form.getByLabel("Picture (optional)", { exact: true });
  await file.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(form).toContainText("Use a JPEG, PNG or WebP picture.");
  await file.setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await expect(form).toContainText("couldn't be opened as a picture");
  const big = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 3000;
    canvas.height = 2000;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#2662df";
    context.fillRect(0, 0, 3000, 2000);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await file.setInputFiles({ name: "hall.png", mimeType: "image/png", buffer: Buffer.from(big, "base64") });
  await expect(form.getByRole("button", { name: "Replace" })).toBeVisible();
  await form.getByLabel("Describe the picture (optional)").fill("A blue hall");
  // A failed upload keeps the form and says what happened.
  await page.route("**/api/admin/announcement-images", (route) => route.fulfill({ status: 503, body: "{}" }));
  await form.getByRole("button", { name: "Publish" }).click();
  await expect(form.getByRole("alert")).toContainText("The picture wasn't uploaded.");
  await page.unroute("**/api/admin/announcement-images");
  await form.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status")).toContainText("Announcement published.");
  await page.goto("/announcements");
  const card = page.locator(".news-card").filter({ hasText: "Browser test: picture" });
  await card.getByRole("button", { name: "Open picture: A blue hall" }).click();
  const full = page.getByRole("dialog").getByRole("img", { name: "A blue hall" });
  await expect(full).toBeVisible();
  expect(await full.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([1600, 1067]);
  await page.keyboard.press("Escape");
  await page.goto("/admin/announcements");
  const row = page.locator(".admin-report").filter({ hasText: "Browser test: picture" });
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  await row.getByRole("button", { name: "Delete permanently" }).click();
  await expect(row).toHaveCount(0);
});
test("forms explain what is missing and server problems are readable", async ({ page }) => {
  await login(page, "240000002");
  // The report form says what to add instead of a dead button.
  await search(page, "Library");
  await page.getByRole("button", { name: "Report a problem" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Submit report" }).click();
  await expect(dialog).toContainText("Describe what's wrong.");
  await expect(dialog.getByLabel("What's wrong?")).toBeFocused();
  await dialog.getByLabel("What's wrong?").fill("Browser test: server problem");
  await page.route("**/api/reports", (route) => route.fulfill({ status: 500, body: "boom" }));
  await dialog.getByRole("button", { name: "Submit report" }).click();
  await expect(dialog).toContainText("The campus server had a problem.");
  await expect(dialog.getByLabel("What's wrong?")).toHaveValue("Browser test: server problem");
  await page.unroute("**/api/reports");
  await page.keyboard.press("Escape");
  // Place details.
  await adminPage(page, "Places");
  await page.getByRole("row", { name: /^Canteen Campus/ }).getByRole("button", { name: "Edit" }).click();
  await dialog.getByLabel("Contact").fill(" ");
  await dialog.getByRole("button", { name: "Save details" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a contact");
  await page.keyboard.press("Escape");
  // Timetable times can be typed loosely, and must be in order.
  await page.goto("/schedule");
  await page.getByRole("button", { name: /Add a class/ }).click();
  await dialog.getByRole("button", { name: "Save class" }).click();
  await expect(dialog).toContainText("Add the course.");
  await dialog.getByLabel("Course").fill("ENG 1");
  await dialog.getByLabel("Starts").fill("1030");
  await dialog.getByLabel("Ends").fill("9");
  await dialog.getByRole("button", { name: "Save class" }).click();
  await expect(dialog.getByLabel("Starts")).toHaveValue("10:30");
  await expect(dialog).toContainText("The class must end after it starts.");
  await dialog.getByLabel("Ends").click();
  await page.getByRole("option", { name: "11:20" }).click();
  await expect(dialog.getByLabel("Ends")).toHaveValue("11:20");
  await expect(page.locator(".time-popover")).toHaveCount(0);
  await expect(dialog).not.toContainText("must end after");
  // Escape closes only the list first.
  await dialog.getByLabel("Ends").click();
  await page.keyboard.press("Escape");
  await expect(dialog.getByLabel("Course")).toBeVisible();
});
test("administrators get their own app and can switch to the student view", async ({ page }) => {
  await login(page, "240000002");
  await expect(page).toHaveURL(/\/admin\/reports$/);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const names = await nav.getByRole("link").evaluateAll((links) =>
    links.map((a) => a.querySelector(".nav-full, span")?.textContent),
  );
  expect(names).toEqual([
    "Reports",
    "Places",
    "Campus map",
    ...(features.announcements ? ["Announcements"] : []),
    "Insights",
    "Users",
  ]);
  // The old address and its tab still lead to the right page.
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/reports$/);
  // A place's editor has its own address and survives a refresh.
  await adminPage(page, "Places");
  await page.getByRole("row", { name: /^Canteen Campus/ }).getByRole("button", { name: "Edit" }).click();
  await expect(page).toHaveURL(/\/admin\/places\?edit=\d+$/);
  await page.reload();
  await expect(page.getByRole("dialog").getByLabel("Name")).toHaveValue("Canteen");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/admin\/places$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Student view shows the students' menu, even after a refresh, until Administration is opened.
  await page.getByRole("button", { name: "Your account" }).first().click();
  await page.getByRole("button", { name: "View as a student" }).click();
  await expect(page.getByRole("heading", { name: "Where to?" })).toBeVisible();
  await page.reload();
  await expect(nav.getByRole("link", { name: "Saved places" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Users" })).toHaveCount(0);
  await nav.getByRole("link", { name: "Administration" }).click();
  await expect(page).toHaveURL(/\/admin\/reports$/);
  await expect(nav.getByRole("link", { name: "Users" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Saved places" })).toHaveCount(0);
});
test("admins can search reports, announcements and accounts", async ({ page }) => {
  await login(page, "240000002");
  await adminPage(page, "Users");
  const accounts = page.getByRole("searchbox", { name: "Search accounts" });
  await accounts.fill("2401030");
  await expect(page.locator(".admin-list-row")).toHaveCount(5);
  await accounts.fill("campus admin");
  await expect(page.locator(".admin-list-row")).toHaveCount(1);
  await accounts.fill("nobody here");
  await expect(page.getByText("Nothing matches “nobody here”")).toBeVisible();
  await page.getByRole("button", { name: "Clear the search" }).click();
  await expect(accounts).toHaveValue("");
  // Other tests register accounts too, so count at least the seven seeded ones.
  expect(await page.locator(".admin-list-row").count()).toBeGreaterThanOrEqual(7);

  await adminPage(page, "Announcements");
  for (const title of ["Browser test: search one", "Browser test: search two"]) {
    await page.getByRole("button", { name: "New announcement" }).click();
    await page.getByRole("dialog").getByLabel("Title").fill(title);
    await page.getByRole("dialog").getByLabel("Message").fill(`About ${title.endsWith("one") ? "the canteen" : "printing"}.`);
    await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  const posts = page.getByRole("searchbox", { name: "Search announcements" });
  await posts.fill("printing");
  await expect(page.locator(".admin-report")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Showing/ })).toContainText("1");
  await posts.press("Escape");
  await expect(posts).toHaveValue("");

  await adminPage(page, "Reports");
  await page.getByRole("searchbox", { name: "Search reports" }).fill("#999");
  await expect(page.getByText("Nothing matches “#999”")).toBeVisible();
});
test("a place can be found from any page with the side menu or Ctrl+K", async ({ page }) => {
  await login(page, "240103049");
  await page.getByRole("link", { name: /My reports/ }).click();
  await page.keyboard.press("ControlOrMeta+k");
  const finder = page.getByRole("dialog", { name: "Find a place" });
  await expect(finder.getByRole("group", { name: "Popular" })).toContainText("Library");
  const input = finder.getByRole("combobox", { name: "Find a place" });
  await input.fill("d20");
  await expect(finder.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await input.fill("D201");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.locator(".location-details h3")).toHaveText("D201");
  // From the side menu, the place just opened comes first.
  await page.getByRole("link", { name: "Timetable" }).click();
  await page.locator(".finder-trigger").click();
  await expect(finder.getByRole("group", { name: "Recent" })).toContainText("D201");
  await input.fill("nothing like this");
  await expect(finder).toContainText("No places match");
  await page.keyboard.press("Escape");
  await expect(finder).toHaveCount(0);
  // On a phone the search sits in the top bar.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator(".compact-search").click();
  await input.fill("library");
  await finder.getByRole("option", { name: /Library/ }).first().click();
  await expect(page.locator(".location-details h3")).toHaveText(/Library/);
});
test("readers can search announcements and their own reports", async ({ page }) => {
  await login(page, "240000002");
  await adminPage(page, "Announcements");
  for (const title of ["Browser test: lift repair", "Browser test: quiz night"]) {
    await page.getByRole("button", { name: "New announcement" }).click();
    await page.getByRole("dialog").getByLabel("Title").fill(title);
    await page.getByRole("dialog").getByLabel("Message").fill("Details follow.");
    await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.goto("/announcements");
  await expect(page.getByRole("heading", { name: "Announcements" })).toBeVisible();
  const news = page.getByRole("searchbox", { name: "Search announcements" });
  await news.fill("quiz");
  await expect(page.locator(".news-card")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^All/ })).toContainText("1");
  await news.fill("no such thing");
  await expect(page.getByText("Nothing matches “no such thing”")).toBeVisible();

  await page.goto("/map");
  await search(page, "Canteen");
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByRole("dialog").getByLabel("What's wrong?").fill("Browser test: search my reports");
  await page.getByRole("dialog").getByRole("button", { name: "Submit report" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "My reports" }).click();
  const mine = page.getByRole("searchbox", { name: "Search your reports" });
  await mine.fill("search my reports");
  await expect(page.locator(".report-card")).toHaveCount(1);
  await mine.fill("zzz");
  await expect(page.getByText("Nothing matches “zzz”")).toBeVisible();
  await page.getByRole("button", { name: "Clear the search" }).click();
  await expect(mine).toHaveValue("");
});
test("actions confirm themselves with a toast, and some can be undone", async ({ page }) => {
  await login(page, "240000002");
  // Saving a place, then undoing the removal.
  await search(page, "Library");
  await page.getByRole("button", { name: /^Save place/ }).click();
  const toasts = page.getByRole("list", { name: "Notifications" });
  await expect(toasts).toContainText("Library saved.");
  await page.getByRole("button", { name: /^Remove saved/ }).click();
  await expect(toasts).toContainText("Library removed from saved places.");
  await toasts.getByRole("button", { name: "Undo" }).click();
  await expect(toasts).toContainText("Library saved.");
  await expect(page.getByRole("button", { name: /^Remove saved/ })).toBeVisible();
  // A role change says what happened and can be undone.
  await adminPage(page, "Users");
  await page.getByRole("combobox", { name: "Omar role" }).selectOption("teacher");
  await expect(toasts).toContainText("Omar is now a teacher.");
  await toasts.getByRole("button", { name: "Undo" }).click();
  await expect(toasts).toContainText("Omar is a student again.");
  await expect(page.getByRole("combobox", { name: "Omar role" })).toHaveValue("student");
  // Failures stay until closed.
  await page.route("**/api/admin/users/*/roles", (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.getByRole("combobox", { name: "Omar role" }).selectOption("admin");
  const failure = toasts.getByRole("alert");
  await expect(failure).toContainText("The campus server had a problem.");
  await failure.getByRole("button", { name: "Dismiss" }).click();
  await expect(failure).toHaveCount(0);
});
test("on a phone the map sheet, key, steps and Back work like an app", async ({ page }) => {
  await login(page, "240103049");
  await page.setViewportSize({ width: 390, height: 844 });
  // The key is folded away until asked for.
  const key = page.locator(".map-legend");
  await expect(key).toBeHidden();
  await page.getByRole("button", { name: "Key" }).click();
  await expect(key).toBeVisible();
  await page.getByRole("button", { name: "Key" }).click();
  // Back closes the sheet without leaving the map.
  await page.getByRole("button", { name: "Explore" }).click();
  const sheet = page.locator(".explore-panel.mobile-open");
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/map$/);
  // Tapping the handle makes the sheet full height.
  await page.getByRole("button", { name: "Explore" }).click();
  await page.getByRole("button", { name: "Make the panel bigger" }).click();
  await expect(sheet).toHaveAttribute("data-sheet", "full");
  // After planning a route, the steps are one tap away.
  await page.getByRole("textbox", { name: "Search campus" }).fill("D201");
  await page.locator(".location-list").getByRole("button", { name: /D201/ }).first().click();
  await page.getByRole("button", { name: "Find route", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "Steps" }).click();
  await expect(page.getByRole("region", { name: "Route directions" })).toBeInViewport();
  // Typing never zooms the page on iPhone.
  expect(
    await page.getByRole("textbox", { name: "Search campus" }).evaluate((e) => getComputedStyle(e).fontSize),
  ).toBe("16px");
});
test("insights lead with headline numbers and a day-by-day chart", async ({ page }) => {
  await login(page, "240000002");
  await search(page, "Library");
  await adminPage(page, "Insights");
  await expect(page.getByRole("button", { name: "Last 7 days" })).toHaveAttribute("aria-pressed", "true");
  const tiles = page.locator(".insight-tile");
  await expect(tiles).toHaveCount(4);
  await expect(tiles.first()).toContainText("Searches");
  await expect(tiles.first().locator("strong")).not.toHaveText("0");
  // Every day of the period has a column, and each says its value.
  const days = page.locator(".day-chart-col");
  await expect(days).toHaveCount(7);
  await expect(days.last()).toHaveAttribute("aria-label", /\d+ search/);
  await page.getByRole("button", { name: "All time" }).click();
  await expect(page.getByText("Last 60 days")).toBeVisible();
});
