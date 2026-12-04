import { PrismaClient, type UserRole } from "@prisma/client";
import { hashPasswordArgon2id } from "../src/server/auth/password";
import { ensureDevSeedOpeningBalance } from "../src/server/finance/seed-opening-balance";

const prisma = new PrismaClient();

async function seedHierarchy(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Development/test seed must NEVER be run in production.");
  }

  const devPassword = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";
  const passwordHash = hashPasswordArgon2id(devPassword);

  const existingRoot = await prisma.user.findUnique({
    where: { username: "masteradmin" },
    select: { id: true },
  });

  if (existingRoot) {
    const opening = await prisma.$transaction(async (tx) => {
      return ensureDevSeedOpeningBalance(tx, existingRoot.id);
    });
    console.log(
      `Seed already present (masteradmin exists). Opening balance status: ${opening.created ? "posted" : "already exists"} (${opening.amount}).`
    );
    return;
  }

  async function createNode(opts: {
    username: string;
    email: string;
    fullName: string;
    role: UserRole;
    parentId: string | null;
    createdBy: string | null;
    ancestors: Array<{ ancestorId: string; depth: number }>;
  }) {
    const user = await prisma.user.create({
      data: {
        username: opts.username,
        email: opts.email,
        fullName: opts.fullName,
        role: opts.role,
        parentId: opts.parentId,
        createdBy: opts.createdBy,
        status: "ACTIVE",
        preferredLocale: "hi-en",
      },
    });

    await prisma.userHierarchyPath.createMany({
      data: [
        { ancestorId: user.id, descendantId: user.id, depth: 0 },
        ...opts.ancestors.map((a) => ({
          ancestorId: a.ancestorId,
          descendantId: user.id,
          depth: a.depth + 1,
        })),
      ],
    });

    await prisma.userCredential.create({
      data: {
        userId: user.id,
        passwordHash,
      },
    });

    await prisma.account.create({
      data: { userId: user.id },
    });

    await prisma.userEntitlement.create({
      data: {
        userId: user.id,
        configuredBy: opts.createdBy ?? user.id,
      },
    });

    if (opts.parentId) {
      await prisma.parentChildBalance.create({
        data: {
          parentUserId: opts.parentId,
          childUserId: user.id,
        },
      });
    }

    return user;
  }

  const masterAdmin = await createNode({
    username: "masteradmin",
    email: "masteradmin@odfun.local",
    fullName: "OD Fun Master Admin",
    role: "MASTER_ADMIN",
    parentId: null,
    createdBy: null,
    ancestors: [],
  });

  // Branch A
  const subAdminA = await createNode({
    username: "subadmin_a",
    email: "subadmin_a@odfun.local",
    fullName: "Sub Admin Alpha",
    role: "SUB_ADMIN",
    parentId: masterAdmin.id,
    createdBy: masterAdmin.id,
    ancestors: [{ ancestorId: masterAdmin.id, depth: 0 }],
  });

  const masterA = await createNode({
    username: "master_a",
    email: "master_a@odfun.local",
    fullName: "Master Alpha",
    role: "MASTER",
    parentId: subAdminA.id,
    createdBy: subAdminA.id,
    ancestors: [
      { ancestorId: masterAdmin.id, depth: 1 },
      { ancestorId: subAdminA.id, depth: 0 },
    ],
  });

  const superAgentA = await createNode({
    username: "superagent_a",
    email: "superagent_a@odfun.local",
    fullName: "Super Agent Alpha",
    role: "SUPER_AGENT",
    parentId: masterA.id,
    createdBy: masterA.id,
    ancestors: [
      { ancestorId: masterAdmin.id, depth: 2 },
      { ancestorId: subAdminA.id, depth: 1 },
      { ancestorId: masterA.id, depth: 0 },
    ],
  });

  const agentA = await createNode({
    username: "agent_a",
    email: "agent_a@odfun.local",
    fullName: "Agent Alpha",
    role: "AGENT",
    parentId: superAgentA.id,
    createdBy: superAgentA.id,
    ancestors: [
      { ancestorId: masterAdmin.id, depth: 3 },
      { ancestorId: subAdminA.id, depth: 2 },
      { ancestorId: masterA.id, depth: 1 },
      { ancestorId: superAgentA.id, depth: 0 },
    ],
  });

  await createNode({
    username: "player_a",
    email: "player_a@odfun.local",
    fullName: "Client Player Alpha",
    role: "CLIENT",
    parentId: agentA.id,
    createdBy: agentA.id,
    ancestors: [
      { ancestorId: masterAdmin.id, depth: 4 },
      { ancestorId: subAdminA.id, depth: 3 },
      { ancestorId: masterA.id, depth: 2 },
      { ancestorId: superAgentA.id, depth: 1 },
      { ancestorId: agentA.id, depth: 0 },
    ],
  });

  // Branch B (for strict cross-branch isolation verification)
  const subAdminB = await createNode({
    username: "subadmin_b",
    email: "subadmin_b@odfun.local",
    fullName: "Sub Admin Beta",
    role: "SUB_ADMIN",
    parentId: masterAdmin.id,
    createdBy: masterAdmin.id,
    ancestors: [{ ancestorId: masterAdmin.id, depth: 0 }],
  });

  await prisma.$transaction(async (tx) => {
    await ensureDevSeedOpeningBalance(tx, masterAdmin.id);
  });

  console.log("Development/test hierarchy seeded:", {
    masterAdmin: masterAdmin.username,
    subAdminA: subAdminA.username,
    subAdminB: subAdminB.username,
  });
}

seedHierarchy()
  .catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
