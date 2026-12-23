"""Login Garmin local (environ une fois par an) et export des tokens pour le Worker.

Le mot de passe Garmin reste sur cette machine : seuls les tokens OAuth sont exportés.
Usage : python scripts/garmin_login.py [chemin_sortie]
"""
import json
import sys
import urllib.request
from getpass import getpass

import truststore

# Magasin de certificats Windows : couvre antivirus / proxy qui inspectent le HTTPS.
truststore.inject_into_ssl()

import garth  # noqa: E402

CONSUMER_URL = "https://thegarth.s3.amazonaws.com/oauth_consumer.json"


def main(out_path: str) -> None:
    email = input("Email Garmin : ")
    password = getpass("Mot de passe Garmin : ")
    garth.login(email, password, prompt_mfa=lambda: input("Code MFA : "))
    o1 = garth.client.oauth1_token
    o2 = garth.client.oauth2_token
    with urllib.request.urlopen(CONSUMER_URL) as r:
        consumer = json.load(r)
    tokens = {
        "consumer": {"key": consumer["consumer_key"], "secret": consumer["consumer_secret"]},
        "oauth1": {"token": o1.oauth_token, "secret": o1.oauth_token_secret, "mfa_token": o1.mfa_token},
        "oauth2": {"access_token": o2.access_token, "expires_at": o2.expires_at * 1000},
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(tokens, f)
    print(f"Tokens écrits dans {out_path}. Ne jamais committer ce fichier.")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "garmin_tokens.json")
