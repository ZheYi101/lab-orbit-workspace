#!/usr/bin/env python3
"""Read Lab Orbit's library and exchange files with its resource explorer."""

import argparse
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4


DEFAULT_URL = "http://127.0.0.1:8000"
ARXIV_ID = re.compile(r"(?:[0-9]{4}\.[0-9]{4,5}|[a-zA-Z][a-zA-Z0-9.-]*/[0-9]{7})(?:v[0-9]+)?")
STORED_FILE = re.compile(r"/api/files/[a-zA-Z0-9_-]+")
MAX_UPLOAD = 15 * 1024 * 1024


def multipart(source, parent):
    with source.open("rb") as handle:
        content = handle.read(MAX_UPLOAD + 1)
    if not content or len(content) > MAX_UPLOAD:
        raise ValueError("Upload must be between 1 byte and 15 MiB.")

    boundary = uuid4().hex
    preview_name = source.name.replace('"', "%22").replace("\r", "%0D").replace("\n", "%0A")
    media_type = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
    field = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"parent_id\"\r\n\r\n{parent}\r\n"
        if parent is not None else ""
    )
    header = (
        f'{field}--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{preview_name}"\r\n'
        f"Content-Type: {media_type}\r\n\r\n"
    )
    return f"multipart/form-data; boundary={boundary}", header.encode("utf-8") + content + f"\r\n--{boundary}--\r\n".encode("ascii")


class Client:
    def __init__(self, base_url):
        parsed = urlsplit(base_url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.query or parsed.fragment:
            raise ValueError("Use an HTTP or HTTPS site URL without a query or fragment.")
        self.base_url = base_url.rstrip("/")
        self.token = os.environ.get("LABORBIT_TOKEN")
        if not self.token:
            email = os.environ.get("LABORBIT_EMAIL")
            password = os.environ.get("LABORBIT_PASSWORD")
            if not email or not password:
                raise ValueError("Set LABORBIT_EMAIL and LABORBIT_PASSWORD, or LABORBIT_TOKEN.")
            credentials = self.json("/api/auth/login", {"email": email, "password": password})
            self.token = credentials["access_token"]

    def request(self, path, body=None, content_type=None):
        request = Request(self.base_url + path, data=body)
        if self.token:
            request.add_unredirected_header("Authorization", "Bearer " + self.token)
        if content_type:
            request.add_header("Content-Type", content_type)
        return urlopen(request, timeout=60)

    def json(self, path, payload=None):
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        with self.request(path, body, "application/json" if body else None) as response:
            return json.load(response)

    def papers(self, query="", source="all"):
        return self.json("/api/library?" + urlencode({"q": query, "source": source}))

    def paper_pdf(self, paper_id, output):
        paper = next((record for record in self.papers() if record["id"] == paper_id), None)
        if paper is None:
            raise ValueError(f"Paper {paper_id} is unavailable. Check `papers` for visible IDs.")

        pdf_url = paper.get("pdf_url") or ""
        parsed_pdf = urlsplit(pdf_url)
        same_site = not parsed_pdf.netloc or parsed_pdf.netloc == urlsplit(self.base_url).netloc
        if same_site and STORED_FILE.fullmatch(parsed_pdf.path):
            with self.request(parsed_pdf.path) as response:
                return save(response, output, f"paper-{paper_id}.pdf", verify_pdf=True)

        identifier = paper.get("arxiv_id") or ""
        if parsed_pdf.scheme == "https" and parsed_pdf.hostname in {"arxiv.org", "www.arxiv.org", "export.arxiv.org"}:
            if parsed_pdf.path.startswith("/pdf/"):
                pdf_id = parsed_pdf.path.removeprefix("/pdf/").removesuffix(".pdf")
                if ARXIV_ID.fullmatch(pdf_id):
                    identifier = pdf_id
        if not ARXIV_ID.fullmatch(identifier):
            source_url = paper.get("source_url") or pdf_url
            raise ValueError(f"No stored or arXiv PDF is available for paper {paper_id}. Source: {source_url or '(unknown)'}")

        official_url = "https://arxiv.org/pdf/" + quote(identifier, safe="/")
        request = Request(official_url, headers={"User-Agent": "LabOrbit Agent/1.0", "Accept": "application/pdf"})
        with urlopen(request, timeout=60) as response:
            return save(response, output, identifier.replace("/", "_") + ".pdf", verify_pdf=True)


def save(response, output, fallback, verify_pdf=False):
    file_size = response.headers.get("Content-Length")
    first_bytes = response.read(1024) if verify_pdf else b""
    if verify_pdf and b"%PDF-" not in first_bytes:
        raise ValueError("The server response is not a PDF.")
    if output is None:
        filename = response.headers.get_filename() or fallback
        filename = filename.replace("\\", "/").rsplit("/", 1)[-1]
        if filename in ("", ".", "..") or ":" in filename:
            raise ValueError("Specify a filename with --output.")
        output = Path(filename)
    try:
        target = output.open("xb")
    except FileExistsError:
        raise ValueError(f"Output already exists: {output}") from None
    try:
        with target:
            target.write(first_bytes)
            shutil.copyfileobj(response, target)
            if file_size and target.tell() != int(file_size):
                raise ValueError("The download ended before all bytes arrived.")
    except (OSError, ValueError, KeyboardInterrupt):
        output.unlink(missing_ok=True)
        raise
    return {"path": str(output.resolve()), "size": output.stat().st_size}


def parser():
    root = argparse.ArgumentParser(description="Use Lab Orbit resources and papers from a terminal. Results are JSON.")
    root.add_argument("--url", default=os.environ.get("LABORBIT_URL", DEFAULT_URL), help=f"Site root, usually {DEFAULT_URL}")
    commands = root.add_subparsers(dest="command", required=True)

    listing = commands.add_parser("files", help="List items in the root or a folder")
    listing.add_argument("--parent", type=int, help="Folder ID")
    folder = commands.add_parser("mkdir", help="Create a folder in the explorer")
    folder.add_argument("name")
    folder.add_argument("--parent", type=int, help="Parent folder ID")
    upload = commands.add_parser("upload", help="Upload one file to the root or a folder")
    upload.add_argument("file", type=Path)
    upload.add_argument("--parent", type=int, help="Folder ID")
    download = commands.add_parser("download", help="Download a file by its explorer ID")
    download.add_argument("file_id", type=int)
    download.add_argument("--output", type=Path)

    papers = commands.add_parser("papers", help="List visible library papers with their identifiers and sources")
    papers.add_argument("--query", default="", help="Search title, authors, identifier or abstract")
    papers.add_argument("--source", default="all", choices=("all", "recommendation", "seminar"))
    pdf = commands.add_parser("paper-pdf", help="Download a library paper's stored PDF or official arXiv PDF")
    pdf.add_argument("paper_id", type=int, help="Library record ID from `papers`")
    pdf.add_argument("--output", type=Path)
    return root


def run(args, client):
    base = "/api/resources/files"
    if args.command == "files":
        suffix = f"?parent_id={args.parent}" if args.parent is not None else ""
        return client.json(base + suffix)
    if args.command == "mkdir":
        return client.json(base + "/folders", {"name": args.name, "parent_id": args.parent})
    if args.command == "upload":
        content_type, body = multipart(args.file, args.parent)
        with client.request(base + "/upload", body, content_type) as response:
            return json.load(response)
    if args.command == "download":
        with client.request(f"{base}/{args.file_id}/download") as response:
            return save(response, args.output, str(args.file_id))
    if args.command == "papers":
        return client.papers(args.query, args.source)
    return client.paper_pdf(args.paper_id, args.output)


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        result = run(args, Client(args.url))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except HTTPError as error:
        with error:
            body = error.read(4096).decode("utf-8", errors="replace")
        try:
            detail = json.loads(body).get("detail", body)
        except (ValueError, AttributeError):
            detail = error.reason
        print(f"lab-agent: HTTP {error.code}: {detail}", file=sys.stderr)
        return 1
    except (URLError, OSError, ValueError, KeyError) as error:
        print(f"lab-agent: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
