import io
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest

from lorebo_sdk.errors import SkillPackageError
from lorebo_sdk.skills import PublishedSkills, Skill, SkillPackage
from lorebo_sdk.tools import SkillToolPolicy


def skill_package(files: dict[str, str]) -> bytes:
    payload = io.BytesIO()

    with zipfile.ZipFile(payload, "w") as archive:
        for path, text in files.items():
            archive.writestr(path, text)

    return payload.getvalue()


@pytest.mark.parametrize(
    ("skill", "title", "references"),
    [
        (Skill.CAPTURE, "# Lorebo Capture", ["managed-ggl-read.md", "writeback-policy.md"]),
        (Skill.EXPLORE, "# Lorebo Explore", ["managed-ggl-read.md"]),
    ],
)
async def test_bundled_instructions_load_on_first_use_and_are_cached(
    skill: Skill, title: str, references: list[str]
) -> None:
    source = PublishedSkills()

    with patch("socket.socket.connect", side_effect=AssertionError("unexpected network access")):
        instructions = await source.instructions(skill)

    assert title in instructions
    assert [line for line in instructions.splitlines() if line.startswith("# references/")] == [
        f"# references/{reference}" for reference in references
    ]
    assert "get_governance_scenarios_for_tool" in instructions
    assert "`get_governance_scenario`" in instructions
    assert {"get_governance_scenarios_for_tool", "get_governance_scenario"} <= (
        SkillToolPolicy.available_tools(skill, "local:notes")
    )

    with patch("lorebo_sdk.skills.files", side_effect=AssertionError("unexpected archive read")):
        assert await source.instructions(skill) == instructions


async def test_bundled_instructions_reject_changed_archive_bytes(tmp_path: Path) -> None:
    source = PublishedSkills()
    directory = tmp_path / "skill_packages"
    directory.mkdir()
    archive = directory / f"{Skill.CAPTURE}-{PublishedSkills.VERSION}.zip"
    archive.write_bytes(skill_package({"lorebo-capture/SKILL.md": "Changed."}))

    with patch("lorebo_sdk.skills.files", return_value=tmp_path):
        with pytest.raises(SkillPackageError, match="does not match its digest"):
            await source.instructions(Skill.CAPTURE)

    assert "# Lorebo Capture" in await source.instructions(Skill.CAPTURE)


def test_instructions_start_with_the_skill_and_append_its_references() -> None:
    package = skill_package(
        {
            "lorebo-capture/SKILL.md": "Capture the durable part.",
            "lorebo-capture/references/writeback.md": "Search before creating.",
            "lorebo-capture/agents/openai.yaml": "host metadata",
        }
    )

    instructions = SkillPackage.read_instructions(package, Skill.CAPTURE)

    assert instructions == (
        "Capture the durable part.\n\n# references/writeback.md\n\nSearch before creating."
    )


def test_package_without_skill_document_is_rejected() -> None:
    package = skill_package({"lorebo-capture/references/writeback.md": "Search."})

    with pytest.raises(SkillPackageError, match="has no SKILL.md"):
        SkillPackage.read_instructions(package, Skill.CAPTURE)


def test_package_with_a_path_outside_the_skill_is_rejected() -> None:
    package = skill_package(
        {
            "lorebo-capture/SKILL.md": "Capture.",
            "lorebo-capture/../secret.md": "No.",
        }
    )

    with pytest.raises(SkillPackageError, match="unexpected path"):
        SkillPackage.read_instructions(package, Skill.CAPTURE)


def test_package_that_is_not_a_zip_archive_is_rejected() -> None:
    with pytest.raises(SkillPackageError, match="not a zip archive"):
        SkillPackage.read_instructions(b"not a zip", Skill.EXPLORE)
