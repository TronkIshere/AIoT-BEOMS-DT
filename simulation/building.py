BUILDING = {
    "id": "hec",
    "label": "HEC Building",
    "campus": "Van Hien University · Ho Chi Minh City",
    "source": "SIMULATED",
    "timezone": "Asia/Ho_Chi_Minh",
}


def make_floor(level, rooms):
    floor_id = "b1" if level == -1 else f"f{level}"
    return {
        "id": floor_id,
        "level": level,
        "label": "Basement" if level == -1 else f"Level {level:02}",
        "rooms": [
            {"id": f"{floor_id}-{slug}", "label": label, "kind": kind}
            for slug, label, kind in rooms
        ],
    }


FLOORS = [
    make_floor(-1, [("parking", "Basement parking", "parking"), ("electrical", "Electrical room", "electrical"),
                    ("services", "Building services", "services"), ("corridor", "Circulation", "corridor")]),
    make_floor(1, [("lobby", "Main lobby", "lobby"), ("office", "Administration", "office"),
                   ("services", "Visitor services", "services"), ("corridor", "Circulation", "corridor")]),
    *[
        make_floor(level, [
            ("class-a", f"Classroom {level}A", "classroom"),
            ("class-b", f"Classroom {level}B", "classroom"),
            ("lab", "Learning library" if level == 7 else f"Teaching lab {level}", "library" if level == 7 else "lab"),
            ("corridor", "Circulation", "corridor"),
        ]) for level in range(2, 8)
    ],
    make_floor(8, [("hall", "Multipurpose hall", "hall"), ("class-b", "Classroom 8B", "classroom"),
                   ("lab", "Teaching lab 8", "lab"), ("corridor", "Circulation", "corridor")]),
]

DEVICES = [
    {"id": "substation", "label": "Incoming supply", "location_id": "b1", "profile": "network-node"},
    {"id": "mdb", "label": "Main distribution board", "location_id": "b1", "profile": "SDM630MCT", "unit": 1},
    *[
        {"id": f"meter-{floor['id']}", "label": f"{floor['label']} meter", "location_id": floor["id"],
         "profile": "SDM630MCT", "unit": index + 2}
        for index, floor in enumerate(FLOORS)
    ],
    {"id": "branch-f2-class-a", "label": "Classroom 2A branch meter", "location_id": "f2-class-a",
     "profile": "SDM120CTM", "unit": 11},
    {"id": "dc-lab", "label": "12 V DC laboratory bench", "location_id": "dc-lab", "profile": "INA226"},
    {"id": "gateway", "label": "Virtual Raspberry Pi 5", "location_id": "b1", "profile": "gateway"},
]

TOPOLOGY = [
    {"from": "substation", "to": "mdb", "domain": "AC"},
    *[{"from": "mdb", "to": f"meter-{floor['id']}", "domain": "AC"} for floor in FLOORS],
    *[{"from": f"meter-{floor['id']}", "to": room["id"], "domain": "AC"}
      for floor in FLOORS for room in floor["rooms"]],
    {"from": "dc-lab", "to": "led-12v", "domain": "DC"},
    {"from": "dc-lab", "to": "fan-12v", "domain": "DC"},
]

SCHEDULES = {"normal": {"start": "07:30", "end": "18:00"}, "exam": {"start": "07:00", "end": "20:00"},
             "timezone": BUILDING["timezone"]}
