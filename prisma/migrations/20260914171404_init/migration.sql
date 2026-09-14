-- CreateEnum
CREATE TYPE "TransitMode" AS ENUM ('BUS', 'TRAM', 'TRAIN', 'COACH', 'FERRY');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransitFeed" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "staticUrl" TEXT NOT NULL,
    "license" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),

    CONSTRAINT "TransitFeed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Stop" (
    "id" TEXT NOT NULL,
    "feedId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "parentExternalId" TEXT,

    CONSTRAINT "Stop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Route" (
    "id" TEXT NOT NULL,
    "feedId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "shortName" TEXT NOT NULL,
    "longName" TEXT,
    "mode" "TransitMode" NOT NULL,
    "color" TEXT,

    CONSTRAINT "Route_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trip" (
    "id" TEXT NOT NULL,
    "feedId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "headsign" TEXT,
    "directionId" INTEGER,
    "shapeExternalId" TEXT,

    CONSTRAINT "Trip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StopTime" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "stopId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "arrivalSeconds" INTEGER,
    "departureSeconds" INTEGER,
    "pickupAllowed" BOOLEAN NOT NULL DEFAULT true,
    "dropOffAllowed" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "StopTime_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FavoriteStop" (
    "userId" TEXT NOT NULL,
    "stopId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FavoriteStop_pkey" PRIMARY KEY ("userId","stopId")
);

-- CreateTable
CREATE TABLE "SavedJourney" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "originName" TEXT NOT NULL,
    "originLatitude" DECIMAL(9,6) NOT NULL,
    "originLongitude" DECIMAL(9,6) NOT NULL,
    "destinationName" TEXT NOT NULL,
    "destinationLatitude" DECIMAL(9,6) NOT NULL,
    "destinationLongitude" DECIMAL(9,6) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedJourney_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "TransitFeed_provider_city_key" ON "TransitFeed"("provider", "city");

-- CreateIndex
CREATE INDEX "Stop_feedId_name_idx" ON "Stop"("feedId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Stop_feedId_externalId_key" ON "Stop"("feedId", "externalId");

-- CreateIndex
CREATE INDEX "Route_feedId_shortName_idx" ON "Route"("feedId", "shortName");

-- CreateIndex
CREATE UNIQUE INDEX "Route_feedId_externalId_key" ON "Route"("feedId", "externalId");

-- CreateIndex
CREATE INDEX "Trip_routeId_directionId_idx" ON "Trip"("routeId", "directionId");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_feedId_externalId_key" ON "Trip"("feedId", "externalId");

-- CreateIndex
CREATE INDEX "StopTime_stopId_departureSeconds_idx" ON "StopTime"("stopId", "departureSeconds");

-- CreateIndex
CREATE UNIQUE INDEX "StopTime_tripId_sequence_key" ON "StopTime"("tripId", "sequence");

-- CreateIndex
CREATE INDEX "SavedJourney_userId_createdAt_idx" ON "SavedJourney"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "Stop" ADD CONSTRAINT "Stop_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "TransitFeed"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Route" ADD CONSTRAINT "Route_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "TransitFeed"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "TransitFeed"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StopTime" ADD CONSTRAINT "StopTime_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StopTime" ADD CONSTRAINT "StopTime_stopId_fkey" FOREIGN KEY ("stopId") REFERENCES "Stop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FavoriteStop" ADD CONSTRAINT "FavoriteStop_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FavoriteStop" ADD CONSTRAINT "FavoriteStop_stopId_fkey" FOREIGN KEY ("stopId") REFERENCES "Stop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedJourney" ADD CONSTRAINT "SavedJourney_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
