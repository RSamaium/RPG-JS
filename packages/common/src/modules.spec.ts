import { describe, expect, expectTypeOf, test } from "vitest";
import { Context, inject, injector } from "@signe/di";
import { createModule, defineModule, findModules, ModulesToken, orderModuleProviders, provideModules, type Hooks } from "./modules";

describe("canonical module helpers", () => {
  test("defineModule preserves the precise module type and value", () => {
    const module = defineModule({
      engine: {
        onStart: () => "started" as const,
      },
    });

    expect(module.engine.onStart()).toBe("started");
    expectTypeOf(module.engine.onStart).returns.toEqualTypeOf<"started">();
  });

  test("createModule keeps advanced client/server composition isolated", () => {
    const server = { player: { onConnected: () => undefined } };
    const client = { engine: { onStart: () => undefined } };
    const providers = createModule("Feature", [{ server, client }]);

    expect(providers).toHaveLength(2);
    expect(providers[0]).toMatchObject({
      provide: "FeatureModuleServer",
      meta: { server: true, isModule: true },
    });
    expect(providers[1]).toMatchObject({
      provide: "FeatureModuleClient",
      meta: { client: true, isModule: true },
    });
  });

  test("orderModuleProviders lets ModulesToken see a module given after it", async () => {
    const early = { player: { onConnected: () => "early" } };
    const late = { player: { onConnected: () => "late" } };
    const other = { provide: "Other", useValue: 1 };
    const providers = [
      ...createModule("Early", [{ server: early }]),
      provideModules([], "server", (modules, context) => [...findModules(context, "Server").map((m) => m.server), ...modules]),
      other,
      ...createModule("Late", [{ server: late }]),
    ];

    const ordered = orderModuleProviders(providers);
    expect(ordered.map((p: any) => p.provide)).toEqual(["EarlyModuleServer", "LateModuleServer", ModulesToken, "Other"]);

    const context = new Context();
    await injector(context, ordered as any);
    const fns = inject<Hooks>(context, ModulesToken).getHookFunctions("server-player-onConnected");
    expect(fns.map((fn) => fn())).toEqual(["early", "late"]);
  });
});
