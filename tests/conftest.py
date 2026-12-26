import pytest


@pytest.fixture(autouse=True)
def no_real_weather(monkeypatch):
    """Tests never call Open-Meteo: a closed local port fails at once."""
    monkeypatch.setattr("wanderlens.season.FORECAST_URL", "http://127.0.0.1:9/forecast")
    monkeypatch.setattr("wanderlens.season.ARCHIVE_URL", "http://127.0.0.1:9/archive")


@pytest.fixture(autouse=True)
def no_real_timetables(monkeypatch):
    monkeypatch.setattr("wanderlens.transit.BASE_URL", "http://127.0.0.1:9")
