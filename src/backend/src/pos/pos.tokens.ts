/** The POS system adapter (Poster). */
export const POS_PROVIDER = Symbol('POS_PROVIDER');
/** AES-256-GCM cipher of POS tokens. */
export const TOKEN_CIPHER = Symbol('TOKEN_CIPHER');
/** The producer side of the `pos-import` queue. */
export const POS_IMPORT_QUEUE = Symbol('POS_IMPORT_QUEUE');
/** The catalog's entry point for writing the POS menu. */
export const POS_MENU_WRITER = Symbol('POS_MENU_WRITER');
/** The catalog's entry point for the connection management (disconnect, change of account). */
export const POS_CATALOG_LINK = Symbol('POS_CATALOG_LINK');

/** The lots module's entry point for writing the lots of a stock import. */
export const POS_LOT_WRITER = Symbol('POS_LOT_WRITER');

/** The clock of the stock import (venue day, pickup window); tests fix it. */
export const POS_CLOCK = Symbol('POS_CLOCK');
export type PosClock = () => Date;
