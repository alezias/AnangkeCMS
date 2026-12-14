// Shapes of the build manifests, written to
// <outDir>/manifest/ inside the bundle. The shapes live in the contract
// package; this file re-exports them so imports don't churn.
export type {
  BuildTimeFields,
  DocumentRecord,
  RouteRecord,
} from 'preview-contract';
