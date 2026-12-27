CREATE TYPE "PaymentMethod" AS ENUM ('VNPAY', 'COD');
ALTER TABLE "Order" ADD COLUMN "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'VNPAY';
