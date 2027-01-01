import canvasengine from "@canvasengine/compiler";
import { directivePlugin, removeImportsPlugin } from "@rpgjs/vite";
import { resolve } from "node:path";
import { build, defineConfig } from "vite";
import dts from "vite-plugin-dts";
import { fixDeclarationSpecifiers } from "../vite/src/esm-declarations";

const runtimeDir = resolve(process.cwd(), "runtime");
const tsconfigPath = resolve(process.cwd(), "tsconfig.json");

// `@rpgjs/map-builder` is private (not on npm): bundle it so the published dist does not import it.
const external = [
  /@rpgjs\/(?!map-builder)/,
  /@signestack/,
  "canvasengine",
  "pixi.js",
  "esbuild",
  "@canvasengine/presets",
  "rxjs",
];

const resolveOptions = {
  alias: {
    "@common": runtimeDir,
  },
};

type BuildTarget = "client" | "server" | "runtime";

function createBuildConfig(target: BuildTarget, watch: boolean) {
  if (target === "runtime") {
    return {
      configFile: false as const,
      resolve: resolveOptions,
      plugins: [
        dts({
          afterBuild: fixDeclarationSpecifiers,
          include: ["runtime/**/*.ts"],
          outDirs: "dist/runtime",
          entryRoot: "runtime",
          tsconfigPath,
          afterDiagnostic(diagnostics) {
            if (diagnostics.length > 0) throw new Error(`Declaration generation failed with ${diagnostics.length} TypeScript diagnostic(s)`);
          },
        }),
      ],
      build: {
        watch: watch ? {} : undefined,
        outDir: "dist/runtime",
        minify: false,
        lib: {
          entry: {
            index: "runtime/index.ts",
          },
          fileName: "index",
          formats: ["es" as const],
        },
        rollupOptions: {
          external,
          output: {
            preserveModules: true,
            preserveModulesRoot: "runtime",
          },
        },
      },
    };
  }

  const isClient = target === "client";

  return {
    configFile: false as const,
    resolve: resolveOptions,
    plugins: [
      ...(isClient
        ? [
            canvasengine(),
            removeImportsPlugin({ patterns: [/server/] }),
            directivePlugin({ side: "client" as const }),
          ]
        : [
            removeImportsPlugin({ patterns: [/\.ce$/, /client/] }),
            directivePlugin({ side: "server" as const }),
          ]),
      dts({
        afterBuild: fixDeclarationSpecifiers,
        include: ["src/**/*.ts"],
        exclude: ["src/**/*.spec.ts"],
        outDirs: `dist/${target}`,
        entryRoot: "src",
        tsconfigPath,
        afterDiagnostic(diagnostics) {
          if (diagnostics.length > 0) throw new Error(`Declaration generation failed with ${diagnostics.length} TypeScript diagnostic(s)`);
        },
      }),
    ],
    build: {
      watch: watch ? {} : undefined,
      outDir: `dist/${target}`,
      minify: false,
      lib: {
        entry: {
          index: isClient ? "src/index.ts" : "src/server-entry.ts",
          ...(isClient ? { terrain: "src/terrain.ts", "terrain-worker": "src/terrain-worker.ts" } : {}),
        } as Record<string, string>,
        // A module keeps its name; the query of the inline worker (`?worker&inline`) cannot be part of a file name.
        fileName: (_format: string, name: string) => `${name.replace(/[?&]/g, "-")}.js`,
        formats: ["es" as const],
      },
      rollupOptions: {
        external,
        output: {
          preserveModules: true,
          preserveModulesRoot: "src",
        },
      },
    },
  };
}

async function buildStudioPackage(watch = false) {
  const targets: BuildTarget[] = ["client", "server", "runtime"];
  const builds = targets.map((target) => build(createBuildConfig(target, watch)));
  await Promise.all(builds);
  console.log("✅ Build complete");
}

const isWatchMode = process.argv.includes("--watch");
const isBuildCommand = process.argv.includes("build");
const isManualControl = isWatchMode && isBuildCommand;

export default defineConfig(async ({ command }) => {
  if (isManualControl) {
    buildStudioPackage(true);
    return {};
  }

  if (command === "build") {
    await buildStudioPackage();
    process.exit(0);
  }

  return {
    plugins: [],
  };
});
