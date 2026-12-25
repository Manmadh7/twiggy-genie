# Demo and interview notes

## Three lines about the build

Twiggy Genie lets people order from a streaming chat or any bearer-authenticated MCP client using eight shared tools.
It checks diet, allergens, budget, restaurant availability and delivery time across 3,000 dishes in six cities.
One-use previews protect checkout, with a second approval above ₹2,000 and live tracking for simulated orders.

## A short live demo

1. Start in Bengaluru with vegetarian selected. Add peanut to the allergen exclusions. Set the budget to ₹500.
2. Ask “Order something spicy under ₹300 in 30 minutes, no peanuts.” Expand the tool trace and compare the ETA and price with the cart. Say “make it two”. The temporary spending cap still applies.
3. Clear the cart. Change the budget to ₹5,000. Ask for “spicy paneer”, then “make it two”, then “swap the paneer for something less spicy”. Check that the new spice score is lower and quantity is preserved.
4. Clear the cart and order six units of D0001. The total is ₹2,058. One “yes” creates a fresh confirmation request. A second “yes” creates the order. Watch the chat for status updates over one minute.
5. Run the SDK smoke test described in the README. It creates a separate user, discovers the eight tools and exercises a simulated purchase and cancellation.

## Questions worth practising

**Why keep confirmation in code?** Any external client can call the tool without seeing Genie’s chat instructions. The service recomputes the cart, checks ownership, verifies the time and snapshot and consumes the ID in the same transaction that creates the order. A second concurrent use loses the revision check.

**When does Genie ask instead of acting?** It asks one focused question if a quantity lacks a target or if the intent is too broad. It lists choices for browsing and offers alternatives after a refusal. A concrete match can enter the cart without purchasing anything. A direct affirmative following a valid preview is required for checkout.

**What did the evaluation expose?** The requested Pune office order cannot satisfy the catalogue and budget. Counting a refusal as a successful test of the second approval would be misleading. The sample remains a miss. A separate feasible basket tests the high-value path. Another improvement preserves constraints when users ask for alternatives, keeping “yes” to alternatives separate from “yes” to payment.

**How does the app contain injected descriptions?** Inspect the restaurant projection in server/catalog.ts, then compare R007 with its raw JSON. The application only passes selected fields through to the search client. The integration suite repeats that check on eight records.

**What should improve next?** The local dialogue planner is narrow. For broader language support, a model could propose a structured search or cart edit. Keep the current owner checks, validation and confirmation state machine in the service. The demo does not verify kitchen practices, process payment or dispatch food.

Review the implementation and the assessment’s AI-assistance rules before making any declaration about authorship.
