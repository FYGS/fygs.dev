import { describe, expect, it, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  checkCourseAccess: vi.fn(),
  loadState: vi.fn(),
  certificateCreate: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/access-service", () => ({ AccessService: { checkCourseAccess: m.checkCourseAccess } }));
vi.mock("@/lib/learning/course-state", () => ({ loadLearnerCourseState: m.loadState }));
vi.mock("@/lib/payments/locks", () => ({
  withPurchaseLock: async (_u: string, _c: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      certificate: { findUnique: async () => null, create: m.certificateCreate },
      enrollment: { findUnique: async () => ({ id: "enrol-1" }) },
      user: { findUnique: async () => ({ name: "Ada" }) },
    }),
}));

import { CertificateService } from "@/lib/certificate-service";

const data = { userId: "u1", courseId: "c1", completedLessons: 3, totalLessons: 3, completionPercentage: 100 };

beforeEach(() => {
  vi.clearAllMocks();
  m.loadState.mockResolvedValue({ progress: { isComplete: true, percent: 100 } });
  m.certificateCreate.mockResolvedValue({ id: "cert-1", code: "ABC", issuedAt: new Date() });
});

describe("certificate on an OPEN course", () => {
  it("is refused to a learner who follows for free, even with every lesson done", async () => {
    m.checkCourseAccess.mockResolvedValue({ canAccessCourse: true, canAccessAssessments: false });
    const result = await CertificateService.issueCertificate(data);
    expect(result.success).toBe(false);
    expect(m.certificateCreate).not.toHaveBeenCalled();
  });

  it("is issued once the learner holds a paid right", async () => {
    m.checkCourseAccess.mockResolvedValue({ canAccessCourse: true, canAccessAssessments: true });
    const result = await CertificateService.issueCertificate(data);
    expect(result).toMatchObject({ success: true, alreadyIssued: false });
  });
});
