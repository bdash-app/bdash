import pg from "pg";
import { GetClusterCredentialsCommand, RedshiftClient } from "@aws-sdk/client-redshift";
import Postgres from "./Postgres";
import Util from "../Util";
import { zipObject } from "lodash";
import { DataSourceKeys } from "../../renderer/pages/DataSource/DataSourceStore";
import { ConfigSchemasType, TableSummary } from "./Base";
import { Language } from "@hokaccha/sql-formatter";

export default class Redshift extends Postgres {
  private canceled = false;

  static override get key(): DataSourceKeys {
    return "redshift";
  }
  static override get formatType(): Language {
    return "redshift";
  }
  static override get label(): string {
    return "Redshift";
  }
  static override get configSchema(): ConfigSchemasType {
    return [
      { name: "host", label: "Host", type: "string", placeholder: "localhost" },
      { name: "port", label: "Port", type: "number", placeholder: 5432 },
      {
        name: "authType",
        label: "Authentication",
        type: "radio",
        values: ["password", "iam"],
        default: "password",
      },
      {
        name: "user",
        label: "Username",
        type: "string",
        placeholder: process.env.USER,
      },
      { name: "password", label: "Password", type: "password", showIf: { name: "authType", value: "password" } },
      { name: "database", label: "Database", type: "string", required: true },
      { name: "ssl", label: "SSL", type: "checkbox" },
      {
        name: "region",
        label: "Region",
        type: "string",
        placeholder: "Optional - uses AWS default region if empty",
        showIf: { name: "authType", value: "iam" },
      },
      {
        name: "profile",
        label: "Profile",
        type: "string",
        placeholder: "Optional - uses AWS default profile if empty",
        showIf: { name: "authType", value: "iam" },
      },
      {
        name: "clusterIdentifier",
        label: "Cluster identifier",
        type: "string",
        placeholder: "examplecluster",
        showIf: { name: "authType", value: "iam" },
      },
    ];
  }

  override cancel(): Promise<void> {
    this.canceled = true;
    return super.cancel();
  }

  override async _execute(query: string, ...args: any[]): Promise<any> {
    if (this.config.authType !== "iam") {
      return super._execute(query, ...args);
    }

    // The temporary password is only valid with the returned user name, which has an IAM: or IAMA: prefix.
    const { DbUser, DbPassword } = await this.getTemporaryCredentials();
    if (this.canceled) throw new Error("Query is canceled");
    const config = { ...this.getConfig(), user: DbUser, password: DbPassword };
    return this._executeWithConfig(config, query, args);
  }

  override async fetchTables(): Promise<{ name: string; type: string; schema?: string }[]> {
    const query = Util.stripHeredoc(`
      select * from (
          select
              table_schema :: varchar(256) as schema
              , table_name :: varchar(256) as name
              , table_type :: varchar(256) as type
          from
              information_schema.tables
          where
              table_schema not in ('information_schema', 'pg_catalog', 'pg_internal')

          union all

          select
              schemaname as schema
              , tablename as name
              , 'BASE TABLE' as type
          from
              pg_catalog.svv_external_tables
      )
      order by schema, name;
    `);
    const { fields, rows } = await this._execute(query);

    return rows.map((row) => zipObject(fields, row));
  }

  override async fetchTableSummary({ schema, name }: { schema: string; name: string }): Promise<TableSummary> {
    const query = Util.stripHeredoc(`
      select
          column_name
          , data_type
          , case is_nullable when 'NO' then 'NO' else 'YES' end as null
          , column_default as default
      from
          svv_columns
      where
          table_schema = $1
          and table_name = $2;
    `);
    const defs = await this._execute(query, schema, name);

    return { schema, name, defs };
  }

  override dataSourceInfo(): Record<string, any> {
    return {
      type: Redshift.label,
      host: this.config.host,
      port: this.config.port,
      user: this.config.user,
      database: this.config.database,
    };
  }

  private getTemporaryCredentials() {
    const client = new RedshiftClient({
      region: this.config.region || undefined,
      profile: this.config.profile || undefined,
    });
    return client.send(
      new GetClusterCredentialsCommand({
        ClusterIdentifier: this.config.clusterIdentifier,
        DbUser: this.config.user || process.env.PGUSER || pg.defaults.user,
      })
    );
  }
}
