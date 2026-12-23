"""Every knob of the model step, in one place. Each snapshot records the values used."""

from __future__ import annotations

from dataclasses import dataclass, fields


@dataclass(frozen=True)
class Params:
    seed: int = 42

    # Communities (Leiden, CPM objective)
    small_unit_files: int = 40  # below this a unit is one community
    min_parts: int = 5
    max_parts: int = 12
    resolution_points: int = 24  # points on the resolution grid
    resolution_low: float = 0.05
    resolution_high: float = 8.0
    hub_min_fan_in: int = 8
    hub_share: float = 0.2  # a hub has fan-in >= max(hub_min_fan_in, hub_share * files)

    # The folder cut
    min_component_files: int = 2  # of a folder's own (direct) files
    max_component_share: float = 0.4
    folder_bonus: float = 1.0  # a folder earns its place by existing
    narrowness_weight: float = 0.5
    size_penalty: float = 0.5
    isolated_cohesion: float = 0.5

    # What counts as a cluster disagreeing with a folder
    badge_min_files: int = 4  # below this a component is too small to disagree
    split_top_share: float = 0.6
    split_minority_share: float = 0.25
    merge_share: float = 0.7

    def as_dict(self) -> dict:
        return {field.name: getattr(self, field.name) for field in fields(self)}
