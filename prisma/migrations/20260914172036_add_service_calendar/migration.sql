-- CreateTable
CREATE TABLE "ServiceCalendar" (
    "id" TEXT NOT NULL,
    "feedId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "monday" BOOLEAN NOT NULL,
    "tuesday" BOOLEAN NOT NULL,
    "wednesday" BOOLEAN NOT NULL,
    "thursday" BOOLEAN NOT NULL,
    "friday" BOOLEAN NOT NULL,
    "saturday" BOOLEAN NOT NULL,
    "sunday" BOOLEAN NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,

    CONSTRAINT "ServiceCalendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceException" (
    "id" TEXT NOT NULL,
    "feedId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "exceptionType" INTEGER NOT NULL,

    CONSTRAINT "ServiceException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCalendar_feedId_serviceId_key" ON "ServiceCalendar"("feedId", "serviceId");

-- CreateIndex
CREATE INDEX "ServiceException_feedId_date_idx" ON "ServiceException"("feedId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceException_feedId_serviceId_date_key" ON "ServiceException"("feedId", "serviceId", "date");

-- AddForeignKey
ALTER TABLE "ServiceCalendar" ADD CONSTRAINT "ServiceCalendar_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "TransitFeed"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceException" ADD CONSTRAINT "ServiceException_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "TransitFeed"("id") ON DELETE CASCADE ON UPDATE CASCADE;
