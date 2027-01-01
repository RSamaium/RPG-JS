import {
  HudComponent,
  PrebuiltComponentAnimations,
  RpgClient,
  RpgClientEngine,
  RpgGui,
  TitleScreenComponent,
  inject,
  dismissStartupSplash,
} from "@rpgjs/client";
import { defineModule } from "@rpgjs/common";
import {
  prepareSpriteSheetObject,
  resolveAssetSource,
  resolveSpritesheet,
} from "./spritesheet-utils";
import FadeComponent from "./components/fade.ce";
import CinematicComponent from "./components/cinematic.ce";
import { trigger } from "canvasengine";
import UpComponent from "./components/up.ce";
import { studioProjectileGraphics, studioProjectileLooks } from "./projectile-looks";
import {
  configureStudioGameRuntime,
  getGameDataProvider,
  getStudioGameRuntimeConfig,
} from "./data-provider";
import type { StudioGameModuleConfig } from ".";
import { applyStudioTheme } from "./client-theme";
import { createStudioMapPlugins, type StudioMapPlugin } from "./studio-map-plugins";
import { bindInitialStudioEventHitboxes } from "./initial-event-hitboxes-client";
import { collectStudioActionBattleMediaRefs } from "./action-battle-animation-preload";
import { setStudioMediaPreload, waitForStudioMediaPreload } from "./startup-preload";
import { collectMediaIds, warmUpStartupData } from "./startup-warmup";
import { keepStudioApiAnswers } from "./data-provider/http-game-data-provider";
import { TerrainWorkerClient } from "./map-renderer/terrain-renderer/terrain-worker-client";
import { getMaxTerrainLanes } from "./map-renderer/terrain-renderer/terrain-worker-lanes";
import { beginStudioMapLoading, waitForStudioMapReady } from "./studio-map-readiness";

interface GlobalConfig {
  projectId?: string;
  startMapId?: string;
  debugCollisions?: boolean;
  studioPlugins?: StudioMapPlugin[];
  keyboardControls?: Record<string, any>;
  hero?: {
    graphic?: any;
    faceset?: any;
  };
  animations?: Record<string, any>;
  database?: any[];
  audio?: {
    ui?: Record<string, any>;
  };
  menus?: {
    titleScreen?: {
      enabled: boolean;
      settings?: {
        backgroundMusic?: string | null;
        backgroundImage?: string | null;
      };
    };
    hud?: { enabled: boolean };
  };
}

interface RpgClientEngineWithConfig extends RpgClientEngine {
  globalConfig: GlobalConfig;
}

const fadeTrigger = trigger();

const DEFAULT_STUDIO_KEYBOARD_CONTROLS = {
  up: "up",
  down: "down",
  left: "left",
  right: "right",
  action: "space",
  dash: "shift",
  escape: "escape",
  hotbar1: "n1",
  hotbar2: "n2",
  hotbar3: "n3",
  hotbar4: "n4",
  hotbar5: "n5",
  hotbar6: "n6",
  hotbar7: "n7",
  hotbar8: "n8",
  hotbar9: "n9",
  hotbar0: "n0",
};

const normalizeStudioKeyboardControls = (
  current?: Record<string, any>,
  incoming?: Record<string, any>,
) => {
  const merged = {
    ...DEFAULT_STUDIO_KEYBOARD_CONTROLS,
    ...(current ?? {}),
    ...(incoming ?? {}),
  };
  for (const key of Object.keys(DEFAULT_STUDIO_KEYBOARD_CONTROLS)) {
    if (key.startsWith("hotbar") && /^[0-9]$/.test(merged[key])) {
      merged[key] = `n${merged[key]}`;
    }
  }

  if (incoming?.back && !incoming.escape) {
    merged.escape = incoming.back;
  }

  return merged;
};

const resolveMediaId = (value: unknown): string | null => {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const candidate = value as Record<string, unknown>;
    const id = candidate.id ?? candidate._id ?? candidate.mediaId;
    if (typeof id === "string" && id.trim().length > 0) {
      return id;
    }
  }
  return null;
};

const resolveStudioMediaSource = async (value: unknown): Promise<string> => {
  if (value && typeof value === "object") {
    const fileName = (value as Record<string, unknown>).fileName;
    if (typeof fileName === "string" && fileName.trim()) {
      return resolveAssetSource(fileName);
    }
  }
  const id = resolveMediaId(value);
  if (!id) return "";
  try {
    const media = await getGameDataProvider().getMedia(id);
    return resolveAssetSource(media?.fileName);
  } catch {
    return "";
  }
};

export const displayStudioHudOnce = (
  gui: Pick<RpgGui, "display" | "get" | "isDisplaying">,
  engine: RpgClientEngineWithConfig,
): void => {
  if (gui.isDisplaying("hud")) return;

  const currentData = gui.get("hud")?.data();
  const facesetId = resolveMediaId(engine.globalConfig?.hero?.faceset);
  const nextData: Record<string, any> = currentData && typeof currentData === "object"
    ? { ...currentData }
    : {};

  if (facesetId) {
    nextData.faceset = {
      id: facesetId,
      expression: "happy",
    };
  }

  gui.display("hud", nextData);
};

const resolveHeroMediaSpritesheet = async (value: unknown): Promise<any | null> => {
  if (!value) return null;

  if (typeof value === "string") {
    return resolveSpritesheet(value);
  }

  if (typeof value === "object") {
    const media = value as Record<string, any>;
    const mediaId = resolveMediaId(media) ?? undefined;

    if (!media.fileName && mediaId) {
      return resolveSpritesheet(mediaId);
    }

    return prepareSpriteSheetObject(media, mediaId);
  }

  return null;
};

const resolveStudioDatabaseForPreload = async (
  projectId?: string,
): Promise<any[]> => {
  if (!projectId) return [];
  try {
    const database = await getGameDataProvider().getDatabase(projectId);
    return Array.isArray(database) ? database : [];
  } catch (error) {
    console.warn("[StudioGame] combat animation preload database fetch failed", error);
    return [];
  }
};

const resolveActorIllustrationRefs = async (
  database: any[],
): Promise<unknown[]> => {
  const provider = getGameDataProvider();
  const actors = database.filter((record) => (record?.type ?? record?._type) === "actor");
  // The graphics of the actors that have no illustration of their own are asked for together, not one by one.
  provider.prefetchMedia?.(collectMediaIds(
    actors.filter((actor) => !(actor.illustration ?? actor.graphic?.metadata?.illustration)).map((actor) => actor.graphic),
  ));
  const refs = await Promise.all(actors.map(async (actor) => {
    const direct = actor.illustration ?? actor.graphic?.metadata?.illustration;
    if (direct) return direct;
    const graphicId = resolveMediaId(actor.graphic);
    if (!graphicId) return null;
    try {
      const graphicMedia = await provider.getMedia(graphicId);
      return graphicMedia?.metadata?.illustration ?? null;
    } catch {
      return null;
    }
  }));
  return refs.filter(Boolean);
};

export const resolveStudioClientStartupQuery = (search: string): {
  projectId?: string;
  directMapId?: string;
} => {
  const params = new URLSearchParams(search);
  const projectId = params.get("game")?.trim() || undefined;
  const directMapId = params.get("map")?.trim() || undefined;
  return { projectId, directMapId };
};

export const configureStudioClientStartupProject = (
  projectId: string | undefined,
  config: StudioGameModuleConfig,
): void => {
  const runtimeConfig = getStudioGameRuntimeConfig();
  if (!projectId || runtimeConfig.projectId || config.projectId !== undefined) return;
  configureStudioGameRuntime({
    projectId,
    runtimeMode: config.runtimeMode ?? "online",
  });
};

/**
 * The project and the map the page opens: the map of the URL (`?map=`) wins over the start map of the
 * configuration, and the project of the URL (`?game=`) is used when the configuration has none.
 */
export const resolveStudioStartupWarmUp = (
  config: Pick<StudioGameModuleConfig, "projectId" | "startMapId">,
  search: string,
): { projectId?: string; startMapId?: string } => {
  const query = resolveStudioClientStartupQuery(search);
  return {
    projectId: (config.projectId === undefined ? query.projectId : config.projectId) || undefined,
    startMapId: query.directMapId ?? (config.startMapId || undefined),
  };
};

export default (config: StudioGameModuleConfig) => {
  TerrainWorkerClient.configure(config.terrainWorker);
  // In a page the client and the server (standalone) ask for the same data: the answers are shared during the start-up.
  if (typeof window !== "undefined") keepStudioApiAnswers();
  // The module is created long before the engine starts: the game data is already asked for while the engine boots.
  if (typeof window !== "undefined") {
    const startup = resolveStudioStartupWarmUp(config, window.location.search);
    if (startup.projectId) {
      // The project of the URL is configured now (as `onStart` does), so the provider asked is the one the game keeps.
      configureStudioClientStartupProject(startup.projectId, config);
      warmUpStartupData(getGameDataProvider(), startup);
    }
  }
  // Title screen waiting for a deferred connection (see `onConnected`).
  let pendingTitleScreen: (() => Promise<void>) | undefined;
  return defineModule<RpgClient>({
    engine: {
      async onStart(engine: RpgClientEngine<any>) {
        // Boot the terrain workers now: they parse their code while the project and the hero load.
        TerrainWorkerClient.warm(getMaxTerrainLanes() + 1);
        const gui = inject(RpgGui);

        await new Promise((resolve) => setTimeout(resolve, 20));

        const configuredProjectId = getStudioGameRuntimeConfig().projectId;
        const startupQuery = resolveStudioClientStartupQuery(window.location.search);
        const projectId = configuredProjectId
          ?? (config.projectId === undefined ? startupQuery.projectId : config.projectId);
        configureStudioClientStartupProject(projectId ?? undefined, config);

        let response: any = {};
        const provider = getGameDataProvider();

        // The provider keeps what it fetches: asking now for what the next steps need overlaps their round trips
        // with the project request (a round trip to the API costs a few hundred milliseconds).
        const warmUp = (request: Promise<unknown> | undefined) => void request?.catch(() => undefined);
        if (projectId) warmUp(provider.getDatabase(projectId));
        if (config.startMapId && !startupQuery.directMapId) warmUp(provider.getMap(config.startMapId));

        // Configuration projectId takes precedence over URL mode.
        if (projectId) {
          response = await provider.getProject({
            projectId,
          });
        }

        // Without a start map in the configuration, the project says which one the game starts on.
        if (!config.startMapId && !startupQuery.directMapId && response.startMapId) {
          warmUpStartupData(provider, { startMapId: response.startMapId });
        }
        window.gameConfig = response;
        // The look of the interfaces: the one theme the project chose, or the default one.
        applyStudioTheme(response.theme);

        const debugCollisions = config.debugCollisions === true || response.debugCollisions === true || engine.globalConfig?.debugCollisions === true;

        engine.globalConfig = {
          ...engine.globalConfig,
          ...response,
          keyboardControls: normalizeStudioKeyboardControls(
            engine.globalConfig?.keyboardControls,
            response.keyboardControls,
          ),
          projectId: response._id || engine.globalConfig?.projectId,
          startMapId: config.startMapId !== undefined ? config.startMapId : (response.startMapId || engine.globalConfig?.startMapId),
          debugCollisions,
          studioPlugins: createStudioMapPlugins({
            plugins: [
              ...(engine.globalConfig?.studioPlugins ?? []),
              ...(config.studioPlugins ?? []),
            ],
            debugCollisions,
          }),
        };
        (engine as any).configureSound?.({
          projectId: engine.globalConfig.projectId,
          ui: engine.globalConfig.audio?.ui,
        });

        const animationMediaRefs = Object.values(
          engine.globalConfig.animations ?? {},
        ).filter(Boolean);
        const database = await resolveStudioDatabaseForPreload(
          engine.globalConfig.projectId,
        );
        if (database.length > 0) {
          engine.globalConfig.database = database;
        }
        // The projectiles of the database fly with the type of their record: the standard projectile draws them.
        for (const [type, look] of Object.entries(studioProjectileLooks(database))) {
          engine.registerProjectileLook(type, look as any);
        }
        const databaseAnimationMediaRefs =
          collectStudioActionBattleMediaRefs(database);
        const actorMediaRefs = database
          .filter((record) => (record?.type ?? record?._type) === "actor")
          .flatMap((actor) => [actor.graphic, actor.faceset])
          .filter(Boolean);
        // Only the hero is needed to start. The other media (combat animations, actors, illustrations) load
        // while the first map loads, and the map is revealed once they are in: preloading them avoids
        // lazy-load races when a temporary attack/hurt graphic is restored while Pixi is still resolving
        // the spritesheet.
        const addSpritesheets = (sheets: any[]) =>
          sheets
            .filter((value) => value && typeof value === "object")
            .forEach((spritesheet) => engine.addSpriteSheet(spritesheet));
        const heroReferences = [engine.globalConfig.hero?.graphic, engine.globalConfig.hero?.faceset];
        provider.prefetchMedia?.(collectMediaIds(heroReferences));
        addSpritesheets(await Promise.all(
          heroReferences
            .filter(Boolean)
            .map((mediaRef) => resolveHeroMediaSpritesheet(mediaRef)),
        ));
        setStudioMediaPreload((async () => {
          const actorIllustrationRefs = await resolveActorIllustrationRefs(database);
          const mediaRefs = [
            ...animationMediaRefs,
            ...databaseAnimationMediaRefs,
            ...studioProjectileGraphics(database),
            ...actorMediaRefs,
            ...actorIllustrationRefs,
          ].filter(Boolean);
          // Every media of the preload in one request (a hundred at most), then each spritesheet is built from the cache.
          provider.prefetchMedia?.(collectMediaIds(mediaRefs));
          addSpritesheets(await Promise.all(
            mediaRefs.map((mediaRef) => resolveHeroMediaSpritesheet(mediaRef)),
          ));
        })().catch((error) => {
          console.warn("[StudioGame] media preload failed", error);
        }));

        const displayTitleScreen = startupQuery.directMapId
          ? false
          : config.displayTitleScreen
          ?? response.menus?.titleScreen?.enabled
          ?? true;
        const showTitleScreen = async () => {
          const backgroundImage = await resolveStudioMediaSource(
            response.menus?.titleScreen?.settings?.backgroundImage,
          );
          if (backgroundImage && engine.globalConfig.menus?.titleScreen?.settings) {
            engine.globalConfig.menus.titleScreen.settings.backgroundImage = backgroundImage;
          }
          gui.display("rpg-title-screen", {
            title: response.name,
            subtitle: response.subtitle,
            backgroundMusic: response.menus?.titleScreen?.settings?.backgroundMusic,
            backgroundImage,
            version: "v1.0.0",
            localActions: true,
            saveLoad: {
              mode: "load",
              slots: [null, null, null],
            },
            entries: [
              { id: "start", label: "Start" },
              { id: "load", label: "Load" },
            ],
          });
          // The title screen is the first screen the player sees: the startup splash has done its job.
          dismissStartupSplash();
        };
        if (displayTitleScreen) {
          if (engine.isConnectionDeferred?.() && !engine.isConnected?.()) {
            // A sign-in screen (or any deferred connection) comes first: the title waits for the connection, and the
            // startup splash gives way to that first screen.
            pendingTitleScreen = showTitleScreen;
            dismissStartupSplash();
          } else {
            await showTitleScreen();
          }
        }
      },
      async onConnected() {
        const show = pendingTitleScreen;
        pendingTitleScreen = undefined;
        await show?.();
      },
    },
    sprite: {
      async onBeforeRemove(sprite, context) {
        const transition = context.transition;
        if (!transition?.animation) return;
        const timeoutMs = context.timeoutMs ?? transition.duration ?? 700;

        if (transition.graphic !== undefined) {
          await sprite.setAnimation(transition.animation, transition.graphic, 1, {
            timeoutMs,
          });
        } else {
          await sprite.setAnimation(transition.animation, 1, {
            timeoutMs,
          });
        }
      },
    },
    sceneMap: {
      onBeforeLoading: async (scene) => {
        const gui = inject(RpgGui);
        const engine = inject(RpgClientEngine) as RpgClientEngineWithConfig;
        const hasPreviousMap = Boolean(engine.scene.data?.());
        beginStudioMapLoading();
        // The game chose a transition: it already covers the screen, and reveals the map once `onAfterLoading` is done.
        if (engine.sceneTransitions?.running) return;
        void engine.sceneTransitions?.showGuis(false, ["studio-loading"]);
        await new Promise<void>((resolve) => {
          let completed = false;
          const complete = () => {
            if (completed) return;
            completed = true;
            clearTimeout(fallbackTimer);
            resolve();
          };
          const fallbackTimer = setTimeout(complete, hasPreviousMap ? 500 : 100);
          gui.display("studio-loading", {
            fadeTrigger,
            coverDuration: hasPreviousMap ? 120 : 0,
            duration: 180,
            loaderDelay: hasPreviousMap ? 400 : 0,
            maxAssetWait: 1_200,
            onCovered: complete,
            onReveal: () => {
              engine.sceneLoading?.finish();
              void engine.sceneTransitions?.showGuis(true);
            },
            onRevealed: () => {
              if (engine.globalConfig.menus?.hud?.enabled !== false) {
                displayStudioHudOnce(gui, engine);
              }
            },
          });
        });
      },
      onAfterLoading: async (scene) => {
        const gui = inject(RpgGui);
        const engine = inject(RpgClientEngine) as RpgClientEngineWithConfig;
        engine.scene.clearLocalWeather?.();
        const player = engine.scene.getCurrentPlayer?.();
        // Keep project defaults only as a fallback until actor data is hydrated.
        // Never replace the server-synchronized actor animation signal.
        if (player) (player as any).combatAnimations = engine.globalConfig.animations ?? {};
        bindInitialStudioEventHitboxes(scene);
        const loadedScene = engine.scene.data?.();
        await waitForStudioMapReady(loadedScene?.data ?? loadedScene);
        // The map is ready: wait only a moment for the background media still loading.
        await waitForStudioMediaPreload();
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (engine.sceneTransitions?.running) {
          // The player left while the loading screen of the previous map was still there.
          if (gui.isDisplaying("studio-loading")) gui.hide("studio-loading");
          void engine.sceneTransitions.finished().then(() => {
            if (engine.globalConfig.menus?.hud?.enabled !== false) displayStudioHudOnce(gui, engine);
          });
          return;
        }
        fadeTrigger.start();
      },
    },
    gui: [
      {
        id: "studio-cinematic",
        component: CinematicComponent,
      },
      {
        id: "rpg-title-screen",
        component: TitleScreenComponent,
      },
      {
        id: "hud",
        component: HudComponent,
        dependencies: () => {
          const engine = inject(RpgClientEngine) as RpgClientEngineWithConfig;
          return [engine.scene.currentPlayer];
        },
      },
      {
        id: "studio-loading",
        component: FadeComponent,
      },
    ],
    spritesheetResolver: async (id: string) => {
      return resolveSpritesheet(id);
    },
    soundResolver: async (id: string) => {
      try {
        const media = await getGameDataProvider().getMedia(id);
        return {
          id,
          src: resolveAssetSource(media.fileName),
        };
      } catch (error) {
        console.error(`Error resolving sound ${id}:`, error);
      }
    },

    componentAnimations: [
      {
        id: "studio-item-use-fx",
        component: PrebuiltComponentAnimations.Fx,
      },
      {
        id: "up",
        component: UpComponent,
      },
    ],
  });
};
/// <reference path="./types/canvas-engine.d.ts" />
