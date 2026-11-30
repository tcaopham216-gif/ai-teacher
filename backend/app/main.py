from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from sqlmodel import SQLModel
from starlette.staticfiles import StaticFiles

from .api import lessons, sessions
from .config import Settings
from .db import make_engine
from .llm import get_provider
from .ws import router as websocket_router

FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"


class FrontendFiles(StaticFiles):
    async def check_config(self) -> None:
        if Path(self.directory).is_dir():
            await super().check_config()

    async def get_response(self, path: str, scope):
        if (
            path == "." and scope["method"] in ("GET", "HEAD")
            and not (Path(self.directory) / "index.html").is_file()
        ):
            return HTMLResponse(
                '<!doctype html><html lang="vi"><meta charset="utf-8">'
                "<title>AI Teacher</title><h1>AI Teacher</h1>"
                "<p>Backend đang chạy. Giao diện lớp học chưa sẵn sàng.</p></html>",
            )
        return await super().get_response(path, scope)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings if settings is not None else Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = make_engine(settings.database_url)
        try:
            SQLModel.metadata.create_all(engine)
            app.state.engine = engine
            app.state.provider = get_provider(settings)
            app.state.settings = settings
            app.state.active_sessions = set()
            yield
        finally:
            engine.dispose()

    app = FastAPI(title="AI Teacher", lifespan=lifespan)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "llm_provider": settings.llm_provider}

    app.include_router(lessons.router)
    app.include_router(sessions.router)
    app.include_router(websocket_router)
    app.mount("/", FrontendFiles(directory=FRONTEND_DIR, html=True, check_dir=False), name="frontend")
    return app


app = create_app()
