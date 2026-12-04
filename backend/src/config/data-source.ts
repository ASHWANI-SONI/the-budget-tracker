import "reflect-metadata";
import { DataSource } from "typeorm";
import { User } from "../models/User";
import { Bank } from "../models/Bank";
import { BankTemplate } from "../models/BankTemplate";
import { Transaction } from "../models/Transaction";
import dotenv from "dotenv";

dotenv.config();

// Debug: Log if DATABASE_URL is present (not the value itself for security)
console.log('[Config] DATABASE_URL present:', !!process.env.DATABASE_URL);
console.log('[Config] NODE_ENV:', process.env.NODE_ENV);

const isProduction = process.env.NODE_ENV === 'production';

const sslConfig = isProduction
    ? {
          rejectUnauthorized: true,
          ...(process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA } : {}),
      }
    : false;

export const AppDataSource = new DataSource({
    type: "postgres",
    url: process.env.DATABASE_URL,
    // Never auto-synchronize schema in production unless explicitly requested
    synchronize: !isProduction || process.env.TYPEORM_SYNCHRONIZE === 'true',
    logging: false,
    entities: [User, Bank, BankTemplate, Transaction],
    migrations: [],
    subscribers: [],
    ssl: sslConfig,
});
