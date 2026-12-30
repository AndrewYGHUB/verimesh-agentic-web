/**
 * Mounts the Open Agentic Web browser runtime into #agent-app on VeriMesh Procurement Desk
 * and enforces rich native <dialog> confirmation before local irreversible actions run.
 */
import { App } from "./js/app.js";
import { DeskData } from "./js/data.js";
import { ChatFollow } from "./chat-follow.js";

export class AssistantMount {
  static GREETING = "I can compare ECDSA-signed zero-carbon GPU quotes across NordGrid and HeliosGrid, verify policy compliance and carbon caps, prefill the settlement form, look up receipts, and commit or revoke verifiable settlements.";

  static DIALOGS = {
    commit_settlement: {
      title: "Commit verifiable settlement?",
      sentence: "We will commit this compute settlement in your browser ledger and sign an offline-verifiable ECDSA P-256 receipt. No live billing or payment occurs.",
      confirm: "Sign & commit settlement",
      decline: "Don't commit",
    },
    revoke_settlement: {
      title: "Revoke committed settlement?",
      sentence: "We will revoke the settlement below, apply the deterministic cancellation fee shown, and issue a signed ECDSA P-256 revocation receipt.",
      confirm: "Revoke settlement",
      decline: "Keep settlement",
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
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;

      ChatFollow.start(document.querySelector("#agent-app"));
      const needsKey = AssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "AI Desk ready — add your BYOK provider key under AI model settings below to run live multi-agent chats. Manual quote verification & settlement work offline."
          : "VeriMesh 3-agent runtime connected to this desk.";
      }
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The browser AI runtime could not load right now. You can continue using the offline quote verifier, policy guard, and settlement desk directly.";
      }
      console.error("VeriMesh assistant startup failed", error);
      return null;
    }
  }

  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;

    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" requires its own dedicated confirmation.`);
        }
      }
    }

    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = await AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }

    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  static async dialogContent(item) {
    let details = {};
    try {
      details = (await AssistantMount.reviewDetails(item.action, item.arguments)) || {};
    } catch (error) {
      console.error("Could not prepare confirmation details", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})
${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static async reviewDetails(action, args) {
    if (action === "commit_settlement") {
      return AssistantMount.commitDetails(args);
    }
    if (action === "revoke_settlement") {
      return AssistantMount.revokeDetails(args);
    }
    return {};
  }

  static async commitDetails(args) {
    const check = await App.getPage().checkCommit(args);
    if (!check.ok) {
      return { refusal: check.reason };
    }
    const n = check.normalized;
    const complianceText = n.policySnapshot?.requiredCompliance?.length
      ? n.policySnapshot.requiredCompliance.join(", ")
      : "Desk default policy";
    return {
      "Quote ID": n.quoteId,
      "Provider": n.providerId,
      "Cluster": n.clusterId,
      "Workload": `${n.gpuHours} GPU-hours`,
      "Total Amount": `${DeskData.formatUsd(n.expectedTotalCents)} (${n.expectedTotalCents} cents)`,
      "Carbon Footprint": `${n.carbonGPerKwh} gCO2e/kWh (${check.totalCarbonKg} kgCO2e total)`,
      "Compliance Policy": complianceText,
      "Signed Quote Check": check.signatureVerified ? `Verified ECDSA P-256 (${check.signatureVerified.keyFingerprint.slice(0, 12)}...)` : "Direct settlement parameters",
      "Buyer Organization": n.buyerOrg,
      "Buyer Email": n.buyerEmail,
      "Cancellation Terms": check.cancellationPreview,
    };
  }

  static async revokeDetails(args) {
    const check = await App.getPage().checkRevoke(args);
    if (!check.ok) {
      return { refusal: check.reason };
    }
    return {
      "Receipt ID": check.receipt.receiptId,
      "Buyer Organization": check.receipt.buyerOrg,
      "Buyer Email": check.receipt.buyerEmail,
      "Cluster": `${check.receipt.providerId} / ${check.receipt.clusterId}`,
      "Original Total": DeskData.formatUsd(check.receipt.totalCents),
      "Cancellation Fee": `${check.cancellation.feeFormatted} (${check.cancellation.rule})`,
      "Revocation Reason": check.reasonText,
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
    dialog.append(heading, sentence);

    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);

    const entries = Object.entries(content.details || {}).filter(([k]) => k !== "refusal");
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const desc = document.createElement("dd");
        desc.textContent = String(value);
        list.append(term, desc);
      }
      dialog.append(list);
    } else {
      exact.open = true;
    }

    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));

    const declineButton = document.createElement("button");
    declineButton.type = "button";
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));

    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
