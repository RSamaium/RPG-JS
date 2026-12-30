/** Addresses of the pictures a parsed map is drawn with, each once. */
export const tilesetImages = (parsedMap: any): string[] =>
  [...new Set<string>((parsedMap?.tilesets ?? []).map((tileset: any) => tileset?.image?.source).filter(Boolean))];
