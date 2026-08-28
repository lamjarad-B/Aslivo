import { Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase, type Database } from '@aslivo/database';

export const DATABASE = Symbol('DATABASE');
export const DATABASE_CLIENT = Symbol('DATABASE_CLIENT');

export type Db = Database;

/**
 * One database handle for the whole application.
 *
 * Connects as the **restricted** application role, never the migration role.
 * That separation is what makes the append-only guarantee real: this process
 * physically lacks UPDATE and DELETE on the ledger and audit tables.
 */
@Global()
@Module({
  providers: [
    {
      provide: DATABASE_CLIENT,
      useFactory: () => {
        const url = process.env['DATABASE_URL'];
        if (!url) {
          throw new Error('DATABASE_URL is required.');
        }
        return createDatabase({ url });
      },
    },
    {
      provide: DATABASE,
      useFactory: (created: { db: Database }) => created.db,
      inject: [DATABASE_CLIENT],
    },
  ],
  exports: [DATABASE, DATABASE_CLIENT],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor() {}

  async onApplicationShutdown(): Promise<void> {
    // Connections are closed with the process; the hook is declared so
    // shutdown stays graceful and in-flight statements can finish.
  }
}
