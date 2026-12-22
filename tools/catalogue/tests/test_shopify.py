import json
import subprocess

import pytest

from tools.catalogue import shopify
from tools.catalogue.shopify import ShopifyError, gql


def fake_run(stdout, calls=None):
    def run(argv, **kwargs):
        if calls is not None:
            calls.append(argv)
        return subprocess.CompletedProcess(argv, 0, stdout=stdout, stderr="")
    return run


def test_gql_returns_data(monkeypatch):
    out = '{"progress":"working"}\n{"data":{"shop":{"name":"Unika"}}}\n'
    monkeypatch.setattr(shopify.subprocess, "run", fake_run(out))
    assert gql("{ shop { name } }") == {"shop": {"name": "Unika"}}


def test_gql_raises_on_error_envelope(monkeypatch):
    monkeypatch.setattr(shopify.subprocess, "run", fake_run('{"error":{"tryMessage":"Access denied"}}'))
    with pytest.raises(ShopifyError, match="Access denied"):
        gql("{ shop { name } }")


def test_gql_raises_on_user_errors(monkeypatch):
    out = json.dumps({"data": {"a": {"b": {"userErrors": [{"message": "x"}]}}}})
    monkeypatch.setattr(shopify.subprocess, "run", fake_run(out))
    with pytest.raises(ShopifyError):
        gql("mutation {}", mutation=True)


def test_mutation_flag_adds_allow_mutations(monkeypatch):
    calls = []
    monkeypatch.setattr(shopify.subprocess, "run", fake_run('{"data":{}}', calls))
    gql("{ shop { name } }")
    gql("mutation {}", {"a": 1}, mutation=True)
    assert "--allow-mutations" not in calls[0]
    assert "--allow-mutations" in calls[1]
    assert json.loads(calls[1][calls[1].index("--variables") + 1]) == {"a": 1}


def test_gql_raises_when_cli_missing(monkeypatch):
    def run(argv, **kwargs):
        raise FileNotFoundError("shopify")
    monkeypatch.setattr(shopify.subprocess, "run", run)
    with pytest.raises(ShopifyError, match="shopify CLI"):
        gql("{ shop { name } }")


def test_gql_raises_on_nonzero_exit_without_error_envelope(monkeypatch):
    def run(argv, **kwargs):
        return subprocess.CompletedProcess(argv, 1, stdout='{"data":{}}', stderr="boom")
    monkeypatch.setattr(shopify.subprocess, "run", run)
    with pytest.raises(ShopifyError, match="boom"):
        gql("{ shop { name } }")


def test_gql_raises_on_empty_stdout_with_stderr(monkeypatch):
    def run(argv, **kwargs):
        return subprocess.CompletedProcess(argv, 0, stdout="", stderr="not logged in")
    monkeypatch.setattr(shopify.subprocess, "run", run)
    with pytest.raises(ShopifyError, match="not logged in"):
        gql("{ shop { name } }")
