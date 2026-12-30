// Mounts the Open Agentic Web browser runtime into #agent-app on NordGrid Compute Exchange
// and enforces a dedicated modal confirmation <dialog> before lock_capacity_reservation runs.

import { App } from "./js/app.js";
import { ChatFollow } from "./chat-follow.js";

export class NordGridAssistantMount {
  static GREETING = "I can inspect Nordic hydro and geothermal GPU clusters, issue WebCrypto ECDSA P-256 signed quotes, and lock capacity reservations with price-drift verification.";

  static DIALOGS = {
    lock_capacity_reservation: {
      title: "Lock zero-carbon capacity reservation?",
      sentence: "NordGrid will irreversibly reserve these GPU-hours and sign an ECDSA P-256 reservation receipt.",
      confirm: "Lock capacity reservation",
      decline: "Decline reservation",
    },
  };

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      NordGridAssistantMount.engine = booted.engine;
      NordGridAssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = NordGridAssistantMount.review;
      NordGridAssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = NordGridAssistantMount.consent;
      ChatFollow.start(document.querySelector("#agent-app"));
      const needsKey = !booted.engine.mockLLM
        && !booted.engine.publisherFundedLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      if (status) {
        status.textContent = needsKey
          ? "Assistant ready for BYOK key. Add your provider key in AI model settings below, or use the manual workbench."
          : "NordGrid broker connected to this page.";
      }
      if (!needsKey) {
        const first = document.querySelector("#ns-msgs .ns-msg.bot");
        if (first) first.textContent = NordGridAssistantMount.GREETING;
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "Assistant runtime unavailable. All manual quoting, signing, and reservation features remain operational.";
      }
      console.error("NordGrid assistant startup failed", error);
      return null;
    }
  }

  static async review(items) {
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(NordGridAssistantMount.DIALOGS, item.action)) {
          throw new Error(`"${NordGridAssistantMount.DIALOGS[item.action].confirm}" requires standalone confirmation.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    let confirmed = false;
    if (own && Object.hasOwn(NordGridAssistantMount.DIALOGS, items[0].action)) {
      const content = NordGridAssistantMount.dialogContent(items[0]);
      confirmed = await new Promise((resolve) => NordGridAssistantMount.openDialog(content, resolve));
    } else {
      confirmed = await NordGridAssistantMount.defaultReview(items);
    }
    NordGridAssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = NordGridAssistantMount.defaultConsent(info);
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (title) {
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", title.textContent);
      title.tabIndex = -1;
      title.focus();
    }
    const decision = await answer;
    NordGridAssistantMount.keepFocusInChat();
    return decision;
  }

  static dialogContent(item) {
    const details = App.page.describeLockPreview(item.arguments || {});
    return {
      ...NordGridAssistantMount.DIALOGS[item.action],
      details,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");

    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;

    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;

    const list = document.createElement("dl");
    for (const [label, value] of Object.entries(content.details)) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = String(value);
      list.append(dt, dd);
    }

    const exact = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Technical action payload";
    const pre = document.createElement("pre");
    pre.textContent = content.exact;
    exact.append(summary, pre);

    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.textContent = content.confirm;
    confirmBtn.addEventListener("click", () => dialog.close("confirm"));

    const declineBtn = document.createElement("button");
    declineBtn.type = "button";
    declineBtn.className = "assistant-decline";
    declineBtn.textContent = content.decline;
    declineBtn.addEventListener("click", () => dialog.close("decline"));

    actions.append(confirmBtn, declineBtn);
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    });

    dialog.append(heading, sentence, list, exact, actions);
    document.body.append(dialog);
    dialog.showModal();
  }

  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

if (typeof window !== "undefined") {
  await NordGridAssistantMount.start();
}
