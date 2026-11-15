import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "rebanova2026@admin";

export async function action({ request }: ActionFunctionArgs) {
  try {
    const { username, password } = await request.json();

    if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
      return Response.json(
        { authenticated: true },
        {
          headers: {
            "Set-Cookie": "rebanova_admin_session=true; Path=/; HttpOnly; SameSite=Lax",
          },
        }
      );
    }

    return Response.json(
      { authenticated: false, error: "Izina cyangwa ijambo ry'ibanga si byo." },
      { status: 401 }
    );
  } catch {
    return Response.json(
      { authenticated: false, error: "Habaye ikibazo kuri server." },
      { status: 500 }
    );
  }
}

export async function loader({ request }: LoaderFunctionArgs) {
  const cookieHeader = request.headers.get("Cookie") || "";
  const isAuthenticated = cookieHeader.includes("rebanova_admin_session=true");

  if (isAuthenticated) {
    return Response.json({ authenticated: true });
  }

  return Response.json({ authenticated: false }, { status: 401 });
}