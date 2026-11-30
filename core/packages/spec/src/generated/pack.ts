/* Generated from schemas/asf.dev/v1alpha1/pack.schema.json by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */

/**
 * kind: Pack, pack.yaml at the root of a pack repo. Factories must use metadata.name as the pack alias. Spec: docs/factory-as-code/README.md#pack.
 */
export interface Pack {
  apiVersion: "asf.dev/v1alpha1";
  kind: "Pack";
  metadata: Metadata;
  spec: PackSpec;
}
export interface Metadata {
  /**
   * A DNS label (a-z, 0-9, -), at most 63 characters.
   */
  name: string;
}
export interface PackSpec {
  description?: string;
  requires: PackRequires;
}
export interface PackRequires {
  /**
   * The manifest API the pack is written for, for example asf.dev/v1alpha1.
   */
  api: string;
}
