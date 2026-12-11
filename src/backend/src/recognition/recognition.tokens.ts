/** Where shop-window photos are kept (S3-compatible storage). */
export const IMAGE_STORAGE = Symbol('IMAGE_STORAGE');
/** The producer side of the recognition queue. */
export const RECOGNITION_QUEUE = Symbol('RECOGNITION_QUEUE');
/** The lots module's entry point for turning recognised items into draft lots. */
export const DRAFT_LOT_WRITER = Symbol('DRAFT_LOT_WRITER');
