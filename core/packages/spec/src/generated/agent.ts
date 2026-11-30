/* Generated from schemas/asf.dev/v1alpha1/agent.schema.json by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */

/**
 * A name: a DNS label (a-z, 0-9, -), at most 63 characters.
 */
export type DnsLabel = string;
/**
 * [<pack-alias>:]<name>. A bare name is local.
 */
export type Ref = string;

/**
 * kind: Agent, the YAML frontmatter of .factory/agents/<name>.md or a pack's agents/<name>.md. The Markdown body is the prompt; it is required unless spec.extends is set (checked by the resolve layer, not here). Spec: docs/factory-as-code/README.md#agent.
 */
export interface Agent {
  apiVersion: "asf.dev/v1alpha1";
  kind: "Agent";
  metadata: Metadata;
  spec: AgentSpec;
}
export interface Metadata {
  name: DnsLabel;
}
export interface AgentSpec {
  /**
   * An Agent in a pack (<pack-alias>:<name>). Single parent, one level deep.
   */
  extends?: string;
  /**
   * One line.
   */
  description?: string;
  /**
   * A name: a DNS label (a-z, 0-9, -), at most 63 characters.
   */
  runner?: string;
  /**
   * Skill refs loaded for this role. Replaces an inherited list.
   */
  skills?: Ref[];
  /**
   * Tool and MCP server names registered in the service. Replaces an inherited list.
   */
  tools?: string[];
}
