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
