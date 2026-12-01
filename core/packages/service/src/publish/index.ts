// WP-13 Publish (plan §7; invariants 9–12); v0.3 write scopes and stamped comments (V3-11). `createPublisher` is what `wiring.ts` puts in
// `ServiceContext.publisher`.
export { CheckoutError } from './checkout.js';
export { foldPath, foldSegment, forbiddenClassFolded, isDenied, isHiddenTextScopeFolded } from './fold.js';
export {
  createPublisher,
  type FactoryPublisher,
  PublishError,
  type PublishExtras,
  type PublisherDeps,
  type PublisherStore,
} from './publisher.js';
export { countLines, inWriteScope, type WriteScope, writeScopeFor } from './scope.js';
export {
  type CommentStamp,
  hasStamp,
  type OwnComments,
  postStampedComment,
  stamped,
  stampLine,
} from './stamp.js';
export { DEFAULT_TAR_LIMITS, type TarLimits } from './tar-reader.js';
