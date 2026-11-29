import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { strFromU8, unzipSync } from "fflate";

import { SkillPackageError } from "./errors.js";

export const SKILLS = ["lorebo-capture", "lorebo-explore"] as const;

export type Skill = (typeof SKILLS)[number];

export type SkillSource = {
  instructions: (skill: Skill) => Promise<string>;
};

const SKILL_VERSION = "0.4.16";
const SKILL_INSTRUCTIONS_FILE = "SKILL.md";

const SKILL_DIGESTS: Record<Skill, string> = {
  "lorebo-capture": "2d7c326aafb6f8e8edb44696e0cf0c37bd7fd44ae584a6ccaa933147473a6eb8",
  "lorebo-explore": "2310e6ef43d68e79641c0b32a0f2cefab141e07cdf322d8ded5c52b7d71c215b",
};

export function createPublishedSkills(): SkillSource {
  const instructionCache = new Map<Skill, string>();

  return {
    async instructions(skill: Skill): Promise<string> {
      const cached = instructionCache.get(skill);

      if (cached !== undefined) {
        return cached;
      }

      const filename = `${skill}-${SKILL_VERSION}.zip`;
      let skillPackage: Uint8Array;

      try {
        skillPackage = await readFile(new URL(`../skill_packages/${filename}`, import.meta.url));
      } catch (error) {
        throw new SkillPackageError(`could not read bundled skill ${filename}`, { cause: error });
      }

      const digest = createHash("sha256").update(skillPackage).digest("hex");

      if (digest !== SKILL_DIGESTS[skill]) {
        throw new SkillPackageError(`${skill} ${SKILL_VERSION} does not match its digest`);
      }

      const instructions = readSkillInstructions(skillPackage, skill);

      instructionCache.set(skill, instructions);

      return instructions;
    },
  };
}

export function readSkillInstructions(skillPackage: Uint8Array, skill: Skill): string {
  const prefix = `${skill}/`;
  const documents = new Map<string, string>();

  for (const [path, bytes] of Object.entries(unzipSkillPackage(skillPackage, skill))) {
    if (path.endsWith("/")) {
      continue;
    }

    if (!path.startsWith(prefix) || path.split("/").includes("..") || path.includes("\\")) {
      throw new SkillPackageError(`${skill} package contains an unexpected path: ${path}`);
    }

    if (path.endsWith(".md")) {
      documents.set(path.slice(prefix.length), strFromU8(bytes));
    }
  }

  const skillDocument = documents.get(SKILL_INSTRUCTIONS_FILE);

  if (skillDocument === undefined) {
    throw new SkillPackageError(`${skill} package has no ${SKILL_INSTRUCTIONS_FILE}`);
  }

  const references = [...documents.entries()]
    .filter(([path]) => path !== SKILL_INSTRUCTIONS_FILE)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([path, text]) => `# ${path}\n\n${text}`);

  return [skillDocument, ...references].join("\n\n");
}

function unzipSkillPackage(skillPackage: Uint8Array, skill: Skill): Record<string, Uint8Array> {
  try {
    return unzipSync(skillPackage);
  } catch (error) {
    throw new SkillPackageError(`${skill} package is not a zip archive`, { cause: error });
  }
}
