// fengari ships no types; only the small surface used by lua.test.ts is declared.
declare module "fengari" {
  export const lua: {
    LUA_TNIL: number;
    LUA_TNUMBER: number;
    lua_type(L: unknown, idx: number): number;
    lua_tonumber(L: unknown, idx: number): number;
    lua_tostring(L: unknown, idx: number): Uint8Array;
    lua_pop(L: unknown, n: number): void;
  };
  export const lauxlib: {
    luaL_newstate(): unknown;
    luaL_dostring(L: unknown, s: Uint8Array): number;
  };
  export const lualib: { luaL_openlibs(L: unknown): void };
  export function to_luastring(s: string): Uint8Array;
  export function to_jsstring(b: Uint8Array): string;
}
