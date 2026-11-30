/**
 * Staging-Only Idempotent Database Bootstrap
 *
 * Provisions ONLY the baseline infrastructure & QA access required in staging:
 * - Canonical stores (`store-kp-001` Charholi, `store-kp-002` Alephata)
 * - Canonical GarmentCatalog & ServiceType records
 * - Branch-scoped ServiceGarmentPrice & BranchGarmentFavorite records
 * - Staging QA Employee accounts (OWNER, MANAGER, Charholi COUNTER, Alephata COUNTER)
 *
 * Explicitly DOES NOT:
 * - Run in production or against the local development database unless explicitly overridden for disposable tests
 * - Overwrite existing store settings, branch prices, or existing employee PIN hashes
 * - Create sample customers, orders, payments, or delivery records
 * - Reset business sequences
 * - Print PINs, hashes, or database credentials to stdout/logs
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as bcrypt from 'bcryptjs';
import { PrismaClient, Role } from '@prisma/client';
import {
  CANONICAL_FAVORITES,
  CANONICAL_GARMENTS,
  CANONICAL_PRICES,
  CANONICAL_SERVICES,
  CANONICAL_STORES,
} from './canonical-catalog';

const SALT_ROUNDS = 10;

const DISALLOWED_PINS = new Set([
  '0000',
  '1234',
  '000000',
  '111111',
  '222222',
  '333333',
  '444444',
  '555555',
  '666666',
  '777777',
  '888888',
  '999999',
  '123456',
  '654321',
]);

export interface StagingAccountSpec {
  id: string;
  name: string;
  email: string;
  role: Role;
  storeId: string;
  pinEnvVar: string;
}

export const STAGING_QA_ACCOUNTS: StagingAccountSpec[] = [
  {
    id: 'emp-staging-owner',
    name: 'Staging Owner',
    email: 'staging-owner@growfast.internal',
    role: Role.OWNER,
    storeId: 'store-kp-001',
    pinEnvVar: 'STAGING_OWNER_PIN',
  },
  {
    id: 'emp-staging-manager',
    name: 'Staging Manager',
    email: 'staging-manager@growfast.internal',
    role: Role.MANAGER,
    storeId: 'store-kp-001',
    pinEnvVar: 'STAGING_MANAGER_PIN',
  },
  {
    id: 'emp-staging-counter-kp1',
    name: 'Staging Counter Charholi',
    email: 'staging-counter-kp1@growfast.internal',
    role: Role.COUNTER,
    storeId: 'store-kp-001',
    pinEnvVar: 'STAGING_COUNTER_KP1_PIN',
  },
  {
    id: 'emp-staging-counter-kp2',
    name: 'Staging Counter Alephata',
    email: 'staging-counter-kp2@growfast.internal',
    role: Role.COUNTER,
    storeId: 'store-kp-002',
    pinEnvVar: 'STAGING_COUNTER_KP2_PIN',
  },
];

function validatePin(pin: string, label: string): string {
  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error(`${label} must be 4 to 6 numeric digits.`);
  }
  if (DISALLOWED_PINS.has(pin) || new Set(pin.split('')).size === 1) {
    throw new Error(`${label} uses a disallowed weak/dev PIN pattern.`);
  }
  return pin;
}

function generateSecurePin(): string {
  while (true) {
    const candidate = String(crypto.randomInt(100000, 999999));
    if (!DISALLOWED_PINS.has(candidate) && new Set(candidate.split('')).size > 2) {
      return candidate;
    }
  }
}

function assertStagingTargetSafe(): void {
  if (process.env.ALLOW_STAGING_BOOTSTRAP !== 'true') {
    throw new Error(
      'Refusing to run staging bootstrap without explicit ALLOW_STAGING_BOOTSTRAP=true.',
    );
  }
  const dbUrl = process.env.DATABASE_URL || '';
  if (!dbUrl) {
    throw new Error('DATABASE_URL is required.');
  }
  const allowDisposable = process.env.ALLOW_DISPOSABLE_BOOTSTRAP_TEST === 'true';
  if (
    !allowDisposable &&
    (dbUrl.includes('/growfast_laundry') ||
      dbUrl.includes('localhost:5433') ||
      dbUrl.includes('127.0.0.1:5433'))
  ) {
    throw new Error('Refusing to run staging bootstrap against the local development database.');
  }
  if (process.env.GROWFAST_ENV === 'production') {
    throw new Error('Refusing to run staging bootstrap when GROWFAST_ENV=production.');
  }
}

export async function runStagingBootstrap() {
  assertStagingTargetSafe();

  const prisma = new PrismaClient();
  const createdCredentials: {
    employeeId: string;
    role: Role;
    storeId: string;
    pin: string;
  }[] = [];

  try {
    // 1. Stores (create if missing; preserve any existing staging edits)
    for (const store of CANONICAL_STORES) {
      await prisma.store.upsert({
        where: { id: store.id },
        update: {},
        create: {
          id: store.id,
          name: store.name,
          code: store.code,
          address: store.address,
          phone: store.phone,
          expressSurchargePercent: store.expressSurchargePercent,
        },
      });
    }

    // 2. Canonical garments (preserve edits if already present)
    for (const garment of CANONICAL_GARMENTS) {
      await prisma.garmentCatalog.upsert({
        where: { id: garment.id },
        update: {},
        create: garment,
      });
    }

    // 3. Canonical service types
    for (const svc of CANONICAL_SERVICES) {
      await prisma.serviceType.upsert({
        where: { id: svc.id },
        update: {},
        create: svc,
      });
    }

    // 4. Branch-scoped ServiceGarmentPrice (preserve branch customizations via update: {})
    for (const store of CANONICAL_STORES) {
      for (const p of CANONICAL_PRICES) {
        await prisma.serviceGarmentPrice.upsert({
          where: {
            garmentCatalogId_serviceTypeId_storeId: {
              garmentCatalogId: p.garmentId,
              serviceTypeId: p.serviceId,
              storeId: store.id,
            },
          },
          update: {},
          create: {
            garmentCatalogId: p.garmentId,
            serviceTypeId: p.serviceId,
            price: p.price,
            storeId: store.id,
          },
        });
      }
    }

    // 5. Branch favorites (Frequently Used)
    for (const favGroup of CANONICAL_FAVORITES) {
      for (const garmentId of favGroup.garmentIds) {
        await prisma.branchGarmentFavorite.upsert({
          where: {
            storeId_garmentCatalogId: {
              storeId: favGroup.storeId,
              garmentCatalogId: garmentId,
            },
          },
          update: {},
          create: {
            storeId: favGroup.storeId,
            garmentCatalogId: garmentId,
          },
        });
      }
    }

    // 6. QA Employees — strictly create-only if missing; NEVER overwrite existing PIN hashes
    const allowGenerated = process.env.GENERATE_STAGING_PINS === 'true';
    const employeeResults: { id: string; role: Role; storeId: string; status: string }[] = [];

    for (const spec of STAGING_QA_ACCOUNTS) {
      const existing = await prisma.employee.findFirst({
        where: {
          OR: [{ id: spec.id }, { email: spec.email }],
        },
        select: { id: true },
      });

      if (existing) {
        employeeResults.push({
          id: existing.id,
          role: spec.role,
          storeId: spec.storeId,
          status: 'preserved-existing',
        });
        continue;
      }

      const providedPin = process.env[spec.pinEnvVar]?.trim();
      let plainPin: string;
      if (providedPin) {
        plainPin = validatePin(providedPin, spec.pinEnvVar);
      } else if (allowGenerated) {
        plainPin = generateSecurePin();
      } else {
        throw new Error(
          `Missing ${spec.pinEnvVar} for ${spec.id} (or set GENERATE_STAGING_PINS=true).`,
        );
      }

      const pinHash = await bcrypt.hash(plainPin, SALT_ROUNDS);
      await prisma.employee.create({
        data: {
          id: spec.id,
          name: spec.name,
          email: spec.email,
          role: spec.role,
          storeId: spec.storeId,
          pinHash,
          isActive: true,
        },
      });

      employeeResults.push({
        id: spec.id,
        role: spec.role,
        storeId: spec.storeId,
        status: 'created',
      });

      if (!providedPin && allowGenerated) {
        createdCredentials.push({
          employeeId: spec.id,
          role: spec.role,
          storeId: spec.storeId,
          pin: plainPin,
        });
      }
    }

    const credsOutPath = process.env.STAGING_CREDENTIALS_OUT?.trim();
    if (credsOutPath && createdCredentials.length > 0) {
      fs.mkdirSync(path.dirname(credsOutPath), { recursive: true });
      fs.writeFileSync(
        credsOutPath,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            accounts: createdCredentials,
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );
    }

    const counts = {
      stores: await prisma.store.count(),
      garments: await prisma.garmentCatalog.count(),
      services: await prisma.serviceType.count(),
      prices: await prisma.serviceGarmentPrice.count(),
      favorites: await prisma.branchGarmentFavorite.count(),
      employees: await prisma.employee.count(),
      customers: await prisma.customer.count(),
      orders: await prisma.order.count(),
    };

    console.log('Staging bootstrap complete:', JSON.stringify({ counts, employeeResults }));
    return { counts, employeeResults };
  } finally {
    await prisma.$disconnect();
  }
}

if (
  require.main === module ||
  (typeof process !== 'undefined' && process.argv[1]?.includes('bootstrap-staging'))
) {
  runStagingBootstrap().catch((err) => {
    console.error('Staging bootstrap failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
