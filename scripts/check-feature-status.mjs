import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const SCOPES = new Set(["included", "excluded", "deferred"]);
const PHASE_NAMES = { software: "软件", hardware: "硬件", release: "发行" };
const STATUS_NAMES = {
  passed: "通过",
  "in-progress": "进行中",
  "not-started": "未开始",
  blocked: "受阻",
  "not-applicable": "不适用",
  failed: "失败",
};
const PHASES = Object.keys(PHASE_NAMES);
const STATUSES = new Set(Object.keys(STATUS_NAMES));

/** @param {string} markdown @returns {string[]} */
export function readMatrixIds(markdown) {
  return [...markdown.matchAll(/^\s*\|\s*([A-Z]+-\d{2})\s*\|/gm)].map(
    (match) => match[1],
  );
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkKeys(value, allowed, location, errors) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key))
      errors.push(`${location}: unexpected field ${key}`);
  }
}

function isEvidenceLink(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      /^\/[^/]+\/[^/]+\/(?:pull\/[1-9]\d*\/?|releases\/tag\/[^/]+\/?)$/.test(
        url.pathname,
      )
    );
  } catch {
    return false;
  }
}

/** @param {string[]} matrixIds @param {unknown} document @returns {string[]} */
export function validateFeatureStatus(matrixIds, document) {
  const errors = [];
  const expected = new Set();
  for (const id of matrixIds) {
    if (expected.has(id)) errors.push(`matrix: duplicate ID ${id}`);
    expected.add(id);
  }
  if (!isRecord(document)) {
    errors.push("document must be an object");
    return errors;
  }
  checkKeys(document, ["schemaVersion", "features"], "document", errors);
  if (document.schemaVersion !== 1) {
    errors.push(
      "schemaVersion must be 1; unsupported schemas are not accepted",
    );
  }
  if (!Array.isArray(document.features)) {
    errors.push("features must be an array");
    return errors;
  }
  const found = new Set();
  for (const [index, feature] of document.features.entries()) {
    const location = `features[${index}]`;
    if (!isRecord(feature)) {
      errors.push(`${location} must be an object`);
      continue;
    }
    const id = feature.id;
    const label = typeof id === "string" ? id : location;
    checkKeys(feature, ["id", "scope", "scopeNote", ...PHASES], label, errors);
    if (typeof id !== "string" || !/^[A-Z]+-\d{2}$/.test(id)) {
      errors.push(`${location}.id must be a feature ID`);
    } else {
      if (found.has(id)) errors.push(`duplicate ID ${id}`);
      found.add(id);
      if (!expected.has(id)) errors.push(`extra ID ${id}`);
    }
    if (!SCOPES.has(feature.scope)) errors.push(`${label}.scope is unknown`);
    if (typeof feature.scopeNote !== "string") {
      errors.push(`${label}.scopeNote must be a string`);
    } else if (
      (feature.scope === "excluded" || feature.scope === "deferred") &&
      !feature.scopeNote.trim()
    ) {
      errors.push(`${label}.scopeNote must explain excluded/deferred scope`);
    }
    for (const phase of PHASES) {
      const stage = feature[phase];
      const stageLabel = `${label}.${phase}`;
      if (!isRecord(stage)) {
        errors.push(`${stageLabel} must be an object`);
        continue;
      }
      checkKeys(stage, ["status", "evidence"], stageLabel, errors);
      if (!STATUSES.has(stage.status))
        errors.push(`${stageLabel}.status is unknown`);
      if (
        feature.scope === "included" &&
        phase === "software" &&
        stage.status === "not-applicable"
      ) {
        errors.push(
          `${stageLabel}: included software cannot be not-applicable`,
        );
      }
      if (!Array.isArray(stage.evidence)) {
        errors.push(`${stageLabel}.evidence must be an array`);
      } else {
        for (const [evidenceIndex, evidence] of stage.evidence.entries()) {
          if (!isEvidenceLink(evidence)) {
            errors.push(
              `${stageLabel}.evidence[${evidenceIndex}] must be an HTTPS PR/Release link`,
            );
          }
        }
        if (stage.status === "passed" && stage.evidence.length === 0) {
          errors.push(`${stageLabel}: passed requires evidence`);
        }
      }
    }
  }
  for (const id of expected) {
    if (!found.has(id)) errors.push(`missing ID ${id}`);
  }
  return errors;
}

const priorities = ["先做", "跟进", "按需", "暂缓"];
const owners = ["基座", "内置", "市场"];

function tableRows(markdown) {
  return new Map(
    markdown
      .split(/\r?\n/)
      .filter((line) => line.trimStart().startsWith("|"))
      .map((line) => {
        const [, key, ...cells] = line
          .split(/(?<!\\)\|/)
          .map((cell) => cell.trim());
        return [key, cells];
      }),
  );
}

// 使用明细重算，不在脚本里固定各阶段或主责的数量。
export function validatePlanningTables(matrix, plan, features) {
  const requirements = tableRows(matrix);
  const progress = tableRows(plan);
  const errors = [];
  const included = [];
  for (const feature of features) {
    const { id, scope } = feature;
    const tag =
      requirements
        .get(id)?.[1]
        ?.split(/<br\s*\/?>/i)[0]
        .replaceAll("**", "")
        .trim() ?? "";
    if (scope !== "included") {
      const expected = scope === "excluded" ? "排除" : "延期";
      if (tag !== expected) errors.push(id + " 范围应为" + expected);
      continue;
    }
    const [priority, owner, ...extra] = tag.split(/\s*·\s*/);
    if (
      !priorities.includes(priority) ||
      !owners.includes(owner) ||
      extra.length
    ) {
      errors.push(id + " 需要一个优先级和一个主责");
      continue;
    }
    included.push({ feature, priority, owner });
  }
  if (errors.length) return errors;

  function check(rows, header, row, column, expected) {
    const index = rows.get(header)?.indexOf(column) ?? -1;
    if (rows.get(row)?.[index] !== String(expected))
      errors.push([header, row, column].join(" / ") + " 应为 " + expected);
  }
  function checkProgress(group, phase, header, label) {
    for (const [state, column] of Object.entries(STATUS_NAMES)) {
      const count = group.filter(
        ({ feature }) => feature[phase].status === state,
      ).length;
      if (
        state === "failed" &&
        !count &&
        !progress.get(header)?.includes(column)
      )
        continue;
      check(progress, header, label, column, count);
    }
  }
  for (const priority of [...priorities, "长期纳入"]) {
    const group =
      priority === "长期纳入"
        ? included
        : included.filter((item) => item.priority === priority);
    for (const owner of owners)
      check(
        requirements,
        "优先级",
        priority,
        owner,
        group.filter((item) => item.owner === owner).length,
      );
    check(requirements, "优先级", priority, "合计", group.length);
    if (priority !== "长期纳入")
      checkProgress(group, "software", "软件分级", priority);
  }
  for (const [phase, label] of Object.entries(PHASE_NAMES))
    checkProgress(included, phase, "验收", label);
  return errors;
}

async function main() {
  try {
    const matrix = await readFile(
      new URL("../docs/requirements.md", import.meta.url),
      "utf8",
    );
    const document = JSON.parse(
      await readFile(
        new URL("../docs/feature-status.json", import.meta.url),
        "utf8",
      ),
    );
    const ids = readMatrixIds(matrix);
    const errors = validateFeatureStatus(ids, document);
    if (ids.length !== 247 || new Set(ids).size !== 247) {
      errors.push(
        `matrix must contain exactly 247 unique feature IDs; found ${ids.length} rows and ${new Set(ids).size} unique IDs`,
      );
    }
    if (!errors.length) {
      const plan = await readFile(
        new URL("../docs/plan.md", import.meta.url),
        "utf8",
      );
      errors.push(...validatePlanningTables(matrix, plan, document.features));
    }
    if (errors.length) {
      console.error(errors.join("\n"));
      process.exitCode = 1;
    } else {
      console.log(
        `Feature status valid: ${ids.length} unique IDs. Priority, ownership and acceptance totals match.`,
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
