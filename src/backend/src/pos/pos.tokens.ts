/** The POS system adapter (Poster). */
export const POS_PROVIDER = Symbol('POS_PROVIDER');
/** AES-256-GCM cipher of POS tokens. */
export const TOKEN_CIPHER = Symbol('TOKEN_CIPHER');
/** The producer side of the `pos-import` queue. */
export const POS_IMPORT_QUEUE = Symbol('POS_IMPORT_QUEUE');
/** The catalog's entry point for writing the POS menu. */
export const POS_MENU_WRITER = Symbol('POS_MENU_WRITER');
