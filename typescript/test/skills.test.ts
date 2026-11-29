import { readFile } from "node:fs/promises";

import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

import { SkillPackageError } from "../src/errors.js";
import { createPublishedSkills, readSkillInstructions, type Skill } from "../src/skills.js";
import { availableTools } from "../src/tools.js";

vi.mock("node:fs/promises", { spy: true });

function skillPackage(files: Record<string, string>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};

  for (const [path, text] of Object.entries(files)) {
    entries[path] = strToU8(text);
  }

  return zipSync(entries);
}

describe("createPublishedSkills", () => {
  it.each<[Skill, string, string[]]>([
    ["lorebo-capture", "# Lorebo Capture", ["managed-ggl-read.md", "writeback-policy.md"]],
    ["lorebo-explore", "# Lorebo Explore", ["managed-ggl-read.md"]],
  ])("loads and caches bundled instructions for %s", async (skill, title, references) => {
    const source = createPublishedSkills();
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected fetch"));
    const archiveReads = vi.mocked(readFile);

    archiveReads.mockClear();

    try {
      const instructions = await source.instructions(skill);

      expect(instructions).toContain(title);
      expect(instructions.split("\n").filter((line) => line.startsWith("# references/"))).toEqual(
        references.map((reference) => `# references/${reference}`),
      );
      expect(instructions).toContain("get_governance_scenarios_for_tool");
      expect(instructions).toContain("`get_governance_scenario`");
      const tools = availableTools(skill, "local:notes");

      expect(tools.has("get_governance_scenarios_for_tool")).toBe(true);
      expect(tools.has("get_governance_scenario")).toBe(true);
      expect(await source.instructions(skill)).toBe(instructions);
      expect(archiveReads).toHaveBeenCalledTimes(1);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it("rejects changed archive bytes and permits a retry", async () => {
    const source = createPublishedSkills();
    const archive = skillPackage({ "lorebo-capture/SKILL.md": "Changed." });

    vi.mocked(readFile).mockResolvedValueOnce(Buffer.from(archive));

    await expect(source.instructions("lorebo-capture")).rejects.toThrow(
      "does not match its digest",
    );
    await expect(source.instructions("lorebo-capture")).resolves.toContain("# Lorebo Capture");
  });
});

describe("readSkillInstructions", () => {
  it("starts with the skill and appends its references", () => {
    const skillArchive = skillPackage({
      "lorebo-capture/SKILL.md": "Capture the durable part.",
      "lorebo-capture/references/writeback.md": "Search before creating.",
      "lorebo-capture/agents/openai.yaml": "host metadata",
    });

    const instructions = readSkillInstructions(skillArchive, "lorebo-capture");

    expect(instructions).toBe(
      "Capture the durable part.\n\n# references/writeback.md\n\nSearch before creating.",
    );
  });

  it("rejects a package without a skill document", () => {
    const skillArchive = skillPackage({ "lorebo-capture/references/writeback.md": "Search." });

    expect(() => readSkillInstructions(skillArchive, "lorebo-capture")).toThrow(
      new SkillPackageError("lorebo-capture package has no SKILL.md"),
    );
  });

  it("rejects a path outside the skill", () => {
    const skillArchive = skillPackage({
      "lorebo-capture/SKILL.md": "Capture.",
      "lorebo-capture/../secret.md": "No.",
    });

    expect(() => readSkillInstructions(skillArchive, "lorebo-capture")).toThrow("unexpected path");
  });

  it("rejects a package that is not a zip archive", () => {
    expect(() => readSkillInstructions(strToU8("not a zip"), "lorebo-explore")).toThrow(
      "not a zip archive",
    );
  });
});
