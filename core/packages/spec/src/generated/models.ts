/* Generated from schemas/deployment/models.schema.json by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */

/**
 * .factory/models.yaml: the deployment's model map (plan §9, decision D11). Not a spec kind: no envelope. Read from the control repo's protected head; a tier's model ID is write-once (checked at apply, not here).
 */
export interface ModelMap {
  /**
   * The one model provider, for example anthropic.
   */
  provider: string;
  /**
   * The provider plan or route, for example seat.
   */
  plan: string;
  /**
   * Tier -> exact provider model ID.
   */
  tiers: {
    [k: string]: string;
  };
}
