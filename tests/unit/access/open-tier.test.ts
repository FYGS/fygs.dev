import { describe, expect, it } from "vitest";
import { CourseAccessTier, SubscriptionStatus } from "@/lib/generated/prisma/browser";
import { decideEntitlement } from "@/lib/access/entitlement";
import { courseOffer } from "@/lib/access/offer";

const open = { tier: CourseAccessTier.OPEN, enrolled: true, granted: false, purchased: false, refunded: false, subscription: null, isStaff: false };
const active = { status: SubscriptionStatus.ACTIVE, cancelAtPeriodEnd: false, currentPeriodEnd: new Date(Date.now() + 86_400_000) };

describe("OPEN tier: free to follow, paid assessments", () => {
  it("an enrolled learner without a paid right follows the lessons but holds no assessment", () => {
    expect(decideEntitlement(open)).toMatchObject({ eligible: true, entitled: true, source: "free", assessmentsUnlocked: false, lapsed: null });
  });

  it("a visitor who did not enrol is eligible, not entitled, and holds no assessment", () => {
    expect(decideEntitlement({ ...open, enrolled: false })).toMatchObject({ eligible: true, entitled: false, assessmentsUnlocked: false });
  });

  it("a purchase, an active subscription or a grant opens the assessments", () => {
    expect(decideEntitlement({ ...open, purchased: true })).toMatchObject({ entitled: true, source: "purchase", assessmentsUnlocked: true });
    expect(decideEntitlement({ ...open, subscription: active })).toMatchObject({ entitled: true, source: "subscription", assessmentsUnlocked: true });
    expect(decideEntitlement({ ...open, granted: true })).toMatchObject({ entitled: true, source: "grant", assessmentsUnlocked: true });
  });

  it("staff see the assessments", () => {
    expect(decideEntitlement({ ...open, enrolled: false, isStaff: true })).toMatchObject({ entitled: true, source: "staff", assessmentsUnlocked: true });
  });

  it("a refunded or contested purchase keeps the lessons and closes the assessments", () => {
    expect(decideEntitlement({ ...open, refunded: true })).toMatchObject({ entitled: true, assessmentsUnlocked: false, lapsed: null });
    expect(decideEntitlement({ ...open, disputed: true })).toMatchObject({ entitled: true, assessmentsUnlocked: false, lapsed: null });
  });

  it("FREE and PREMIUM courses unlock their assessments exactly with their access", () => {
    const base = { ...open, tier: CourseAccessTier.FREE };
    expect(decideEntitlement(base)).toMatchObject({ entitled: true, assessmentsUnlocked: true });
    const premium = { ...open, tier: CourseAccessTier.PREMIUM };
    expect(decideEntitlement(premium)).toMatchObject({ entitled: false, assessmentsUnlocked: false });
    expect(decideEntitlement({ ...premium, purchased: true })).toMatchObject({ entitled: true, assessmentsUnlocked: true });
  });
});

describe("OPEN offer", () => {
  it("is its own kind, with the price when valid and null otherwise", () => {
    expect(courseOffer(CourseAccessTier.OPEN, 49)).toEqual({ kind: "open", price: 49 });
    expect(courseOffer(CourseAccessTier.OPEN, null)).toEqual({ kind: "open", price: null });
  });
});
