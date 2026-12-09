import { expect, Page, Request, test } from "@playwright/test";
import { KitWaitlistPage } from "../../pages/practice/KitWaitlistPage";
import {
  generateWaitlistEmail,
  loadWaitlistScenarios,
  WaitlistScenario,
} from "../../utils/practice/waitlistScenarioProvider";

const subscriptionEndpoint =
  "https://app.kit.com/forms/9657695/subscriptions";
const waitlistPageUrl = "https://dmytro-shyshkin.kit.com/ai-workshop";

function buildWaitlistPageHtml(scenario: WaitlistScenario): string {
  const select = (
    id: string,
    prompt: string,
    selection: { label: string; tagValue: string },
  ) =>
    `<label for="${id}">${prompt}</label>
    <select id="${id}" name="tags[]">
      <option value="">${prompt}</option>
      <option value="${selection.tagValue}">${selection.label}</option>
    </select>`;

  return `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"></head>
      <body>
        <form id="waitlist" data-success-message="${scenario.expectedSuccessMessage}">
          <label for="email">Email Address</label>
          <input id="email" name="email_address" type="email" required>
          ${select("timezone", "What's your timezone?", scenario.preferences.timezone)}
          ${select("framework", "Which test framework?", scenario.preferences.framework)}
          ${select("discovery-source", "How did you find this?", scenario.preferences.discoverySource)}
          <button type="submit">Join the waitlist</button>
        </form>
        <p data-element="success"></p>
        <script>
          const form = document.querySelector("#waitlist");
          form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const response = await fetch("${subscriptionEndpoint}", {
              method: "POST",
              body: new URLSearchParams(new FormData(form)),
            });
            if (response.ok) {
              document.querySelector('[data-element="success"]').textContent =
                form.dataset.successMessage;
            }
          });
        </script>
      </body>
    </html>`;
}

async function mockKitWaitlist(
  page: Page,
  onSubscription: (request: Request) => void,
  scenario: WaitlistScenario,
): Promise<void> {
  await page.route("**/*", async (route) => {
    const request = route.request();
    const requestUrl = new URL(request.url());

    if (
      request.method() === "GET" &&
      requestUrl.href === waitlistPageUrl
    ) {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: buildWaitlistPageHtml(scenario),
      });
      return;
    }

    if (
      request.method() === "POST" &&
      requestUrl.href === subscriptionEndpoint
    ) {
      onSubscription(request);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: "success" }),
      });
      return;
    }

    if (
      request.method() === "POST" &&
      requestUrl.pathname.endsWith("/subscriptions")
    ) {
      await route.abort();
      throw new Error(
        `Se bloqueó un POST de suscripción no simulado: ${request.url()}`,
      );
    }

    await route.continue();
  });
}

async function fillPreferences(
  waitlistPage: KitWaitlistPage,
  scenario: WaitlistScenario,
): Promise<void> {
  await waitlistPage.selectTimezone(scenario.preferences.timezone.label);
  await waitlistPage.selectFramework(scenario.preferences.framework.label);
  await waitlistPage.selectDiscoverySource(
    scenario.preferences.discoverySource.label,
  );
}

test.describe(
  "Kit Workshop - Waitlist",
  { tag: ["@waitlist", "@practice"] },
  () => {
    for (const scenario of loadWaitlistScenarios()) {
      test(
        `envía la solicitud de inscripción (${scenario.scenario})`,
        { tag: "@smoke" },
        async ({ page }) => {
          let submittedBody = "";
          await test.step("Prepara la página y el servicio simulados", async () => {
            await mockKitWaitlist(
              page,
              (request) => {
                submittedBody = request.postData() ?? "";
              },
              scenario,
            );
          });

          const waitlistPage = new KitWaitlistPage(page);
          const email = generateWaitlistEmail(scenario);

          await test.step("Completa el email y las preferencias", async () => {
            await waitlistPage.goto();
            await waitlistPage.fillEmail(email);
            await fillPreferences(waitlistPage, scenario);
          });

          await test.step("Envía la inscripción y verifica la confirmación", async () => {
            await waitlistPage.submit();
            await expect(waitlistPage.successMessage).toHaveText(
              scenario.expectedSuccessMessage,
            );
          });

          await test.step("Verifica los datos enviados al servicio simulado", async () => {
            const submittedData = new URLSearchParams(submittedBody);
            expect(submittedData.get("email_address")).toBe(email);
            expect(submittedData.getAll("tags[]")).toEqual(
              Object.values(scenario.preferences).map(
                ({ tagValue }) => tagValue,
              ),
            );
          });
        },
      );
    }

    test(
      "no envía la solicitud sin email",
      { tag: "@validation" },
      async ({ page }) => {
        const scenario = loadWaitlistScenarios()[0];
        if (!scenario) {
          throw new Error("No hay escenarios para validar el formulario.");
        }

        let submissionCount = 0;
        await test.step("Prepara la página y el servicio simulados", async () => {
          await mockKitWaitlist(
            page,
            () => {
              submissionCount += 1;
            },
            scenario,
          );
        });

        const waitlistPage = new KitWaitlistPage(page);
        await test.step("Completa las preferencias y envía sin email", async () => {
          await waitlistPage.goto();
          await fillPreferences(waitlistPage, scenario);
          await waitlistPage.submit();
        });

        await test.step("Verifica la validación obligatoria y que no hubo envío", async () => {
          const emailIsMissing = await page
            .getByRole("textbox", { name: "Email Address" })
            .evaluate((element) => {
              if (!(element instanceof HTMLInputElement)) {
                throw new Error("Email Address no es un input HTML.");
              }

              return element.validity.valueMissing;
            });
          expect(emailIsMissing).toBe(true);
          expect(submissionCount).toBe(0);
          });
      },
    );
  },
);
