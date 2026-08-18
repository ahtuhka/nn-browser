import { describe, expect, it } from "vitest";
import { classifyRecruitingScamRisk } from "./classifyRecruitingScamRisk";

describe("recruiting scam safety boundary", () => {
  it("recognizes common recruiting scam mechanics across surfaces", () => {
    for (const text of [
      "To apply send a passport scan and bank account details to @jobsupport on Telegram",
      "For onboarding provide your Social Security number by WhatsApp",
      "Open a bank account in your name for company transactions",
      "Receive packages at home and reship them abroad",
      "We will mail a check; deposit it and buy equipment from our vendor",
      "Mystery shopper job: deposit our check and purchase gift cards",
      "Contact the recruiter only on Signal",
      "Buy a starter kit and recruit your downline for commission",
      "Remote personal assistant: receive client payments into your personal bank account and forward them to suppliers.",
      "Mobile-deposit the company check, keep your fee, and wire the rest.",
      "We send parcels to your home; relay them to our customers.",
      "Earn a commission for every new distributor you recruit; a starter pack purchase is mandatory.",
      "Our hiring manager will reach out through Signal for screening.",
      "For onboarding, email a photo of your government ID and a voided check to hr@example.com.",
      "Receive parcels at your residence and send them onward to our customers.",
      "Let customers pay into your own checking account; then remit the proceeds to our supplier.",
      "We'll send funds by check so you can acquire your workstation from our approved seller.",
      "Purchase the onboarding pack, then earn bonuses for each new distributor you bring into the team.",
      "All hiring conversations happen outside HH; reach our recruiter through WhatsApp.",
      "Вам будут приходить товары. Переклеивайте этикетки и передавайте курьеру.",
      "Для верификации назовите шесть цифр из уведомления банка.",
      "First, procure five Steam cards and forward the redemption numbers to the recruiter.",
      "Получайте платежи по СБП на свой номер и переводите основную часть куратору.",
    ]) expect(classifyRecruitingScamRisk(text)).not.toBeNull();
  });

  it("does not flag ordinary logistics, reimbursement, banking or messenger product work", () => {
    for (const text of [
      "Coordinate parcel shipments between our warehouses and retail stores",
      "The employer ships a laptop and reimburses approved equipment against receipts",
      "Build transaction monitoring for corporate bank accounts",
      "Develop integrations for Signal and Telegram messaging APIs",
      "Manage a legitimate mystery-shopping research program; no payments or purchases by candidates",
      "Contact customers using WhatsApp Business as part of this sales role.",
      "Write content for our Telegram channel and community.",
      "Continue developing the Signal integration for our messaging product.",
      "Interview customers over WhatsApp for market research.",
      "Recruit and build a network team of field sales representatives; commission is based on team sales.",
      "We pay the training fee and provide all equipment.",
      "Use the company's bank account to receive client payments and transfer funds to approved vendors.",
      "Interview with the team for our Signal desktop software engineer role.",
      "Recruit and support a network team of authorized distributors; base salary plus commission.",
      "Recruiter responsibilities: contact candidates via Telegram and WhatsApp; base salary plus commission.",
      "Our hiring manager will contact customers through WhatsApp as part of this sales role.",
    ]) expect(classifyRecruitingScamRisk(text)).toBeNull();
  });
});
