import asyncio

import httpx

from wanderlens.roads import RoadService
from wanderlens.transit import read_walk


def move(kind, side, name, lon):
    return {"maneuver": {"type": kind, "modifier": side, "location": [lon, 33.4]}, "name": name}


def test_driving_turns_carry_street_names():
    steps = [
        move("depart", "right", "Start Road", -111.9),
        move("turn", "slight left", "Rural Road", -111.91),
        move("new name", "straight", "Same Road", -111.92),
        move("turn", "right", "Southern Avenue", -111.93),
        move("arrive", "left", "", -111.94),
    ]
    route = {
        "distance": 4800,
        "duration": 480,
        "geometry": {"coordinates": [[-111.9, 33.4], [-111.94, 33.4]]},
        "legs": [{"steps": steps}],
    }
    client = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"routes": [route]})),
        base_url="https://osrm.test",
    )
    found = asyncio.run(
        RoadService(client, min_interval=0).directions((33.4, -111.9), (33.4, -112))
    )
    assert [(t.direction, t.street) for t in found.turns] == [
        ("LEFT", "Rural Road"),
        ("RIGHT", "Southern Avenue"),
    ]
    assert found.minutes == 8 and found.points[0] == (33.4, -111.9)
    assert read_walk({}) is None
