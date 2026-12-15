import { Context, inject, injector, type Providers } from "@signe/di";
import { orderModuleProviders, type RpgContext, type RpgProviders } from "@rpgjs/common";
import { RpgClientEngine } from "../RpgClientEngine";
import { setInject } from "./inject";
import {
  collectProvidedClientScenes,
  RpgClientSceneRegistry,
} from "../services/gameplayRooms";

interface SetupOptions {
  providers: RpgProviders;
}


export async function startGame(options: SetupOptions): Promise<RpgContext> {
  const context = new Context();
  context['side'] = 'client'
  setInject(context as unknown as RpgContext);

  const sceneRegistry = new RpgClientSceneRegistry(
    collectProvidedClientScenes(options.providers),
  );
  // Module providers go first, so `ModulesToken` sees them whatever their place in the list.
  const providers = orderModuleProviders(
    (options.providers as unknown[]).flat(Infinity),
  ) as Providers;
  await injector(context, [
    { provide: RpgClientSceneRegistry, useValue: sceneRegistry },
    ...providers,
  ]);

  const engine = inject<RpgClientEngine>(context, RpgClientEngine);
  await engine.start();
  return context as unknown as RpgContext;
}
