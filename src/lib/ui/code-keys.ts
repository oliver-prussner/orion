/** For a box that takes a share code: capitals from the phone's keyboard, and no "correction" of CMM into a word. */
export const codeKeys = { autoCapitalize: "characters", autoCorrect: "off", spellCheck: false, autoComplete: "off" } as const;
/** For a search box that takes a name or a code: typed as is. */
export const searchKeys = { ...codeKeys, autoCapitalize: "off", enterKeyHint: "search" } as const;
