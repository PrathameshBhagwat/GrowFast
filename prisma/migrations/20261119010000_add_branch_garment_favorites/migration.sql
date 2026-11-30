-- CreateTable
CREATE TABLE "branch_garment_favorites" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "garment_catalog_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_garment_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_garment_favorites_store_id_garment_catalog_id_key" ON "branch_garment_favorites"("store_id", "garment_catalog_id");

-- CreateIndex
CREATE INDEX "branch_garment_favorites_store_id_idx" ON "branch_garment_favorites"("store_id");

-- CreateIndex
CREATE INDEX "branch_garment_favorites_garment_catalog_id_idx" ON "branch_garment_favorites"("garment_catalog_id");

-- AddForeignKey
ALTER TABLE "branch_garment_favorites" ADD CONSTRAINT "branch_garment_favorites_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_garment_favorites" ADD CONSTRAINT "branch_garment_favorites_garment_catalog_id_fkey" FOREIGN KEY ("garment_catalog_id") REFERENCES "garment_catalog"("id") ON DELETE CASCADE ON UPDATE CASCADE;
