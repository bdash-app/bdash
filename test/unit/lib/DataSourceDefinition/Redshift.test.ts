import assert from "assert";
import { RedshiftClient } from "@aws-sdk/client-redshift";
import Redshift from "../../../../src/lib/DataSourceDefinition/Redshift";

class RecordingRedshift extends Redshift {
  connections: { config: any; query: string }[] = [];

  override _executeWithConfig(config: any, query: string): Promise<any> {
    this.connections.push({ config, query });
    return Promise.resolve({ fields: [], rows: [] });
  }
}

suite("DataSourceDefinition/Redshift", () => {
  const passwordConfig = {
    user: "example-user",
    password: "example-password",
    database: "dev",
  };

  const iamConfig = {
    authType: "iam",
    user: "example-user",
    password: "stale-password",
    database: "dev",
    region: "us-east-1",
    profile: "example-profile",
    clusterIdentifier: "examplecluster",
  };

  const originalSend = RedshiftClient.prototype.send;
  let sendCalls: { input: any; clientConfig: any }[];

  setup(() => {
    sendCalls = [];
    RedshiftClient.prototype.send = function (this: any, command: any): Promise<any> {
      sendCalls.push({ input: command.input, clientConfig: this.config });
      return Promise.resolve({ DbUser: "IAM:example-user", DbPassword: "example-temporary-password" });
    } as any;
  });

  teardown(() => {
    RedshiftClient.prototype.send = originalSend;
  });

  test("config without authType uses the saved password and does not call AWS", async () => {
    const ds = new RecordingRedshift(passwordConfig);
    await ds._execute("select 1");

    assert.strictEqual(sendCalls.length, 0);
    assert.strictEqual(ds.connections[0].query, "select 1");
    assert.strictEqual(ds.connections[0].config.user, "example-user");
    assert.strictEqual(ds.connections[0].config.password, "example-password");
  });

  test("IAM requests a temporary password and connects with the returned user and that password", async () => {
    const ds = new RecordingRedshift(iamConfig);
    await ds._execute("select 1");

    assert.deepStrictEqual(sendCalls[0].input, {
      ClusterIdentifier: "examplecluster",
      DbUser: "example-user",
    });
    assert.strictEqual(ds.connections[0].config.user, "IAM:example-user");
    assert.strictEqual(ds.connections[0].config.password, "example-temporary-password");
  });

  test("IAM passes the profile and region to the client, and leaves empty ones to the SDK", async () => {
    await new RecordingRedshift(iamConfig)._execute("select 1");
    await new RecordingRedshift({ ...iamConfig, profile: "", region: "" })._execute("select 1");

    assert.strictEqual(sendCalls[0].clientConfig.profile, "example-profile");
    assert.strictEqual(await sendCalls[0].clientConfig.region(), "us-east-1");
    assert.strictEqual(sendCalls[1].clientConfig.profile, undefined);
  });
});
