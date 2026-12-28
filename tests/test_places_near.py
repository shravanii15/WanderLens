import asyncio

import httpx

from wanderlens.places import PlaceService


def test_search_looks_around_you_before_anywhere():
    sent = []

    def answer(request):
        sent.append(dict(request.url.params))
        return httpx.Response(200, json=[])

    client = httpx.AsyncClient(transport=httpx.MockTransport(answer), base_url="https://osm.test")
    service = PlaceService(client, min_interval=0)
    asyncio.run(service.search("library", "New York", near=(33.42, -111.94)))
    assert sent[0]["q"] == "library"
    assert sent[0]["bounded"] == "1"
    assert sent[1]["q"] == "library, New York"
    assert sent[2]["q"] == "library"


def test_search_carries_on_when_openstreetmap_refuses_the_server():
    def refuse(request):
        return httpx.Response(403)

    def backup(request):
        properties = {"osm_type": "W", "osm_id": 7, "name": "Bryant Park", "city": "New York"}
        feature = {"properties": properties, "geometry": {"coordinates": [-73.98, 40.75]}}
        return httpx.Response(200, json={"features": [feature]})

    def client(answer):
        return httpx.AsyncClient(transport=httpx.MockTransport(answer), base_url="https://x.test")

    service = PlaceService(client(refuse), min_interval=0, backup=client(backup))
    (place,) = asyncio.run(service.search("Bryant Park", "New York"))
    assert (place.place_id, place.address, place.lat) == ("W7", "Bryant Park, New York", 40.75)


def test_a_search_answered_before_comes_from_the_database(store):
    calls = []

    def answer(request):
        calls.append(1)
        item = {
            "osm_type": "way",
            "osm_id": 991,
            "lat": "40.75",
            "lon": "-73.98",
            "display_name": "Test Park, New York",
            "name": "Test Park",
            "type": "park",
        }
        return httpx.Response(200, json=[item])

    def service():
        transport = httpx.MockTransport(answer)
        client = httpx.AsyncClient(transport=transport, base_url="https://x.test")
        return PlaceService(client, min_interval=0, store=store)

    first = asyncio.run(service().search("Test Park", "New York"))
    again = asyncio.run(service().search("Test Park", "New York"))
    assert [p.place_id for p in first] == [p.place_id for p in again] == ["W991"]
    assert len(calls) == 1
