import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export async function initializeAlephataPricing() {
  const CHARHOLI_ID = 'store-kp-001';
  const ALEPHATA_ID = 'store-kp-002';

  console.log('🔄 Initializing Alephata branch pricing from baseline Charholi catalog...');

  // Verify stores exist
  const alephataStore = await prisma.store.findUnique({ where: { id: ALEPHATA_ID } });
  if (!alephataStore) {
    throw new Error(`Alephata store with ID "${ALEPHATA_ID}" not found in database.`);
  }

  // 1. Fetch Charholi pricing records
  const charholiPrices = await prisma.serviceGarmentPrice.findMany({
    where: { storeId: CHARHOLI_ID },
  });
  console.log(`Found ${charholiPrices.length} Charholi pricing records.`);

  // 2. Fetch existing Alephata pricing records
  const existingAlephataPrices = await prisma.serviceGarmentPrice.findMany({
    where: { storeId: ALEPHATA_ID },
  });
  const existingKeys = new Set(
    existingAlephataPrices.map((p) => `${p.garmentCatalogId}_${p.serviceTypeId}`),
  );
  console.log(`Found ${existingAlephataPrices.length} existing Alephata pricing records.`);

  let createdCount = 0;
  let skippedCount = 0;

  for (const cp of charholiPrices) {
    const key = `${cp.garmentCatalogId}_${cp.serviceTypeId}`;
    if (existingKeys.has(key)) {
      skippedCount++;
      continue;
    }

    await prisma.serviceGarmentPrice.create({
      data: {
        garmentCatalogId: cp.garmentCatalogId,
        serviceTypeId: cp.serviceTypeId,
        storeId: ALEPHATA_ID,
        price: cp.price,
      },
    });
    createdCount++;
  }

  const finalAlephataCount = await prisma.serviceGarmentPrice.count({
    where: { storeId: ALEPHATA_ID },
  });
  const finalCharholiCount = await prisma.serviceGarmentPrice.count({
    where: { storeId: CHARHOLI_ID },
  });
  const finalGlobalCount = await prisma.serviceGarmentPrice.count({
    where: { storeId: null },
  });

  console.log(`✅ Alephata Pricing Initialization Complete:`);
  console.log(`   - Created: ${createdCount}`);
  console.log(`   - Skipped (Already configured): ${skippedCount}`);
  console.log(`   - Charholi Count: ${finalCharholiCount}`);
  console.log(`   - Alephata Count: ${finalAlephataCount}`);
  console.log(`   - Global Count: ${finalGlobalCount}`);

  return {
    createdCount,
    skippedCount,
    finalCharholiCount,
    finalAlephataCount,
    finalGlobalCount,
  };
}

async function main() {
  try {
    await initializeAlephataPricing();
  } catch (err) {
    console.error('Error during Alephata pricing initialization:', err);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

if (
  require.main === module ||
  (typeof process !== 'undefined' && process.argv[1]?.includes('seed-alephata-pricing'))
) {
  main();
}
