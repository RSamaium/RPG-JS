import { describe, expectTypeOf, test } from "vitest";
import { Container, h } from "canvasengine";
import type { RpgContext, RpgProvider, RpgTransitionOption } from "@rpgjs/common";
import {
  provideMmorpg,
  startGame,
  type GuiRegistration,
  type GuiRenderer,
  provideClientGlobalConfig,
  provideClientScenes,
  type RpgClientRoomSceneProps,
  type RpgClientSceneDefinition,
  type RpgAudioChannel,
  type RpgMusicManager,
  type RpgPlaySoundOptions,
  type RpgClientEngine,
  type RpgClientEvent,
  type RpgClientPlayer,
  type HideMapObjectsOptions,
  type RestoreMapObjects,
} from "./index";

describe("client public API types", () => {
  test("custom room scenes infer synchronized state and component props", () => {
    type BattleState = { turn: number };
    const scene: RpgClientSceneDefinition<BattleState> = {
      kind: "battle",
      component(props: RpgClientRoomSceneProps<BattleState>) {
        expectTypeOf(props.room.state()).toEqualTypeOf<BattleState>();
        expectTypeOf(props.descriptor.kind).toEqualTypeOf<string>();
        return h(Container);
      },
    };

    expectTypeOf(provideClientScenes([scene])).toEqualTypeOf<RpgProvider>();
  });
  test("bootstrap and providers expose RPGJS-owned contracts", () => {
    expectTypeOf(provideMmorpg({})).toEqualTypeOf<RpgProvider[]>();
    const assertions = (start: typeof startGame) => {
      expectTypeOf(start({ providers: [] })).toEqualTypeOf<Promise<RpgContext>>();
    };
    expectTypeOf(assertions).toBeFunction();
  });

  test("the Signe Context class is not re-exported", () => {
    // @ts-expect-error Context is available only from direct advanced Signe usage
    type LegacyContext = typeof import("./index")["Context"];
    expectTypeOf<LegacyContext>();
  });

  test("GUI registrations expose renderer-neutral typed data", () => {
    type DialogData = { message: string };
    const registration: GuiRegistration<DialogData> = {
      id: "dialog",
      component: () => null,
      renderer: "canvas",
      data: { message: "Hello" },
    };

    expectTypeOf(registration.renderer).toEqualTypeOf<GuiRenderer | undefined>();
    expectTypeOf(registration.data).toEqualTypeOf<DialogData | undefined>();
  });

  test("temporary music exposes a typed transition controller", () => {
    expectTypeOf<RpgMusicManager["enter"]>().toBeFunction();
    expectTypeOf<RpgMusicManager["leave"]>().toBeFunction();
  });

  test("the established sound API exposes channel and spatial options", () => {
    expectTypeOf<RpgAudioChannel>().toEqualTypeOf<"master" | "music" | "sfx" | "ui">();
    expectTypeOf<RpgPlaySoundOptions>().toMatchTypeOf<{
      volume?: number;
      loop?: boolean;
      channel?: "music" | "sfx" | "ui";
      position?: { x: number; y: number };
      listener?: { x: number; y: number };
    }>();
  });

  test("hideMapObjects takes typed selectors and returns a restore function", () => {
    expectTypeOf<RpgClientEngine["hideMapObjects"]>().parameter(0).toEqualTypeOf<HideMapObjectsOptions>();
    expectTypeOf<RpgClientEngine["hideMapObjects"]>().returns.toEqualTypeOf<RestoreMapObjects>();
    expectTypeOf<RestoreMapObjects>().toEqualTypeOf<() => void>();
    expectTypeOf<RpgClientEngine["isMapObjectHidden"]>().toEqualTypeOf<(id: string) => boolean>();

    const options: HideMapObjectsOptions = {
      events: (event, id) => {
        expectTypeOf(event).toEqualTypeOf<RpgClientEvent>();
        expectTypeOf(id).toEqualTypeOf<string>();
        return true;
      },
      players: "others",
    };
    expectTypeOf(options).toMatchTypeOf<HideMapObjectsOptions>();
    expectTypeOf<{ players: (player: RpgClientPlayer, id: string) => boolean }>().toMatchTypeOf<HideMapObjectsOptions>();
    expectTypeOf<{ events: ["guard"] }>().toMatchTypeOf<HideMapObjectsOptions>();
    // `'others'` only makes sense for players
    expectTypeOf<{ events: "others" }>().not.toMatchTypeOf<HideMapObjectsOptions>();
  });

  test("transitions suggest the built-in effects and accept the ids of a module", () => {
    expectTypeOf<RpgClientEngine["startTransition"]>().parameter(0).toEqualTypeOf<RpgTransitionOption>();
    expectTypeOf<RpgClientEngine["startTransition"]>().returns.toEqualTypeOf<Promise<void>>();
    provideClientGlobalConfig({ transition: "iris", myOwnOption: 1 });
    provideClientGlobalConfig({ transition: { id: "my-effect", duration: 300 } });
    // @ts-expect-error a transition is an id or an object with an id
    provideClientGlobalConfig({ transition: { duration: 300 } });
    // @ts-expect-error the duration is a number of milliseconds
    provideClientGlobalConfig({ transition: { id: "iris", duration: "300" } });
    provideClientGlobalConfig({ transition: { id: "iris", keepGuis: ["chat"] } });
  });

  test("the preload strategy is typed", () => {
    provideClientGlobalConfig({ preload: "all" });
    provideClientGlobalConfig({ preload: ({ map, distance, network }) => {
      expectTypeOf(map.id).toEqualTypeOf<string>();
      expectTypeOf(network.mbps).toEqualTypeOf<number | undefined>();
      return distance < 300;
    } });
    // @ts-expect-error not a strategy
    provideClientGlobalConfig({ preload: "always" });
  });
});
