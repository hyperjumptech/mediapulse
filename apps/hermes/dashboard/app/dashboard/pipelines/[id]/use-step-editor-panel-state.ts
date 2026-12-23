import { useEffect, useMemo, useState } from "react";

export type StepForEditor = {
  id: string;
  agentId: string;
  agentVersion: string;
};

export type FetchAgentSchemas = (
  agentId: string,
  agentVersion: string,
) => Promise<{ inputSchema: unknown; configSchema: unknown } | null>;

const defaultFetchAgentSchemas: FetchAgentSchemas = async (
  agentId: string,
  agentVersion: string,
) => {
  const res = await fetch(
    `/api/agents/${encodeURIComponent(agentId)}/${encodeURIComponent(agentVersion)}/schemas`,
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    inputSchema?: unknown;
    configSchema?: unknown;
  };
  return {
    inputSchema: data.inputSchema ?? null,
    configSchema: data.configSchema ?? null,
  };
};

const isObjectSchemaWithProperties = (
  schema: unknown,
): schema is Record<string, unknown> =>
  schema != null &&
  typeof schema === "object" &&
  !Array.isArray(schema) &&
  (schema as { type?: string }).type === "object" &&
  (schema as { properties?: unknown }).properties != null;

export type StepEditorPanelState = {
  schemas: {
    inputSchema: Record<string, unknown> | null;
    configSchema: Record<string, unknown> | null;
  };
  schemaLoading: boolean;
  activeTab: "input" | "config" | "contract";
  setActiveTab: (tab: "input" | "config" | "contract") => void;
};

const EMPTY_SCHEMAS: StepEditorPanelState["schemas"] = {
  inputSchema: null,
  configSchema: null,
};

const toObjectSchema = (schema: unknown): Record<string, unknown> | null =>
  isObjectSchemaWithProperties(schema) ? schema : null;

/**
 * Encapsulates schema loading, tab state, and reset-on-step-change for the step editor panel.
 *
 * @param selectedStep - The currently selected pipeline step, or null when none selected.
 * @param options - Optional: inject fetchAgentSchemas for tests (defaults to API fetch).
 * @returns Current schemas, loading flag, active tab, and setActiveTab.
 */
export const useStepEditorPanelState = (
  selectedStep: StepForEditor | null,
  options: { fetchAgentSchemas?: FetchAgentSchemas } = {},
): StepEditorPanelState => {
  const { fetchAgentSchemas = defaultFetchAgentSchemas } = useMemo(
    () => options,
    [options],
  );

  const agentKey = selectedStep
    ? `${selectedStep.agentId}@${selectedStep.agentVersion}`
    : null;
  const [loaded, setLoaded] = useState<{
    agentKey: string | null;
    schemas: StepEditorPanelState["schemas"];
  }>({ agentKey: null, schemas: EMPTY_SCHEMAS });
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"input" | "config" | "contract">(
    "input",
  );
  const [lastStepId, setLastStepId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedStep) {
      setLastStepId(null);
      return;
    }
    if (selectedStep.id !== lastStepId) {
      setLastStepId(selectedStep.id);
      setActiveTab("input");
    }
  }, [selectedStep, lastStepId]);

  useEffect(() => {
    if (!selectedStep) {
      return;
    }
    let isCurrent = true;
    setSchemaLoading(true);
    fetchAgentSchemas(selectedStep.agentId, selectedStep.agentVersion)
      .then((result) => {
        if (!isCurrent) {
          return;
        }
        setLoaded({
          agentKey: `${selectedStep.agentId}@${selectedStep.agentVersion}`,
          schemas: {
            inputSchema: toObjectSchema(result?.inputSchema),
            configSchema: toObjectSchema(result?.configSchema),
          },
        });
      })
      .finally(() => {
        if (isCurrent) {
          setSchemaLoading(false);
        }
      });

    return () => {
      isCurrent = false;
      setSchemaLoading(false);
    };
  }, [selectedStep, fetchAgentSchemas]);

  const schemas = loaded.agentKey === agentKey ? loaded.schemas : EMPTY_SCHEMAS;

  return { schemas, schemaLoading, activeTab, setActiveTab };
};
