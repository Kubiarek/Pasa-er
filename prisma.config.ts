import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Bezpieczny fallback wyłącznie na czas `prisma generate` bez ustawionego DATABASE_URL (np. npm ci na Vercel/CI)
    url: process.env.DATABASE_URL?.trim() || "postgresql://localhost:5432/pasazer",
  },
});
