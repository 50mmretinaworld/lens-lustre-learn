/** The one date / time box (Owner, 29 Dec 2026, correction 83). */
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DateBox, dateBoxText, dayText, momentText, textDay, textMoment, type DateBoxProps } from "../date-box";

const said = vi.fn();
function Box(p: Partial<DateBoxProps>) {
  const [v, setV] = useState(p.value ?? "");
  return <><label htmlFor="d">Last day</label><DateBox type="date" id="d" {...p} value={v} onChange={(e) => { said(e.target.value); setV(e.target.value); }} /></>;
}
const box = () => screen.getByRole("combobox", { name: "Last day", hidden: true });

describe("DateBox", () => {
  it("writes days and moments of this device, both ways", () => {
    expect(dateBoxText("date", "2027-01-05")).toBe("5 Jan 2027");
    expect(dateBoxText("datetime-local", "2027-01-05T10:30")).toBe("5 Jan 2027, 10:30");
    expect(dateBoxText("time", "10:30:00")).toBe("10:30");
    expect(dateBoxText("date", null)).toBe("");
    expect(dayText(textDay("2027-01-05"))).toBe("2027-01-05");
    expect(momentText(textMoment("2027-01-05T23:59"))).toBe("2027-01-05T23:59");
    expect(textMoment("")).toBeNull();
  });
  it("opens the calendar at the chosen day; one click chooses and closes", async () => {
    render(<Box value="2027-01-05" />);
    expect(box()).toHaveTextContent("5 Jan 2027");
    fireEvent.click(box());
    fireEvent.click(await screen.findByRole("button", { name: /January 20th, 2027/ }));
    expect(said).toHaveBeenLastCalledWith("2027-01-20");
    expect(box()).toHaveTextContent("20 Jan 2027");
    expect(screen.queryByRole("grid")).toBeNull();
  });
  it("days outside first and last cannot be chosen", async () => {
    render(<Box value="2027-01-05" min="2027-01-04" max="2027-01-10" />);
    fireEvent.click(box());
    expect(await screen.findByRole("button", { name: /January 11th, 2027/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /January 4th, 2027/ })).toBeEnabled();
  });
  it("date and time: a new day keeps the time, and OK closes", async () => {
    const closed = vi.fn();
    render(<Box type="datetime-local" value="2027-01-05T10:30" onBlur={closed} />);
    fireEvent.click(box());
    fireEvent.click(await screen.findByRole("button", { name: /January 6th, 2027/ }));
    expect(said).toHaveBeenLastCalledWith("2027-01-06T10:30");
    fireEvent.change(screen.getByLabelText("Hour"), { target: { value: "18" } });
    expect(said).toHaveBeenLastCalledWith("2027-01-06T18:30");
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(closed).toHaveBeenCalledOnce();
  });
  it("time only: a clock and no calendar; Clear empties, a must-have has no Clear", async () => {
    const { unmount } = render(<Box type="time" value="10:30" />);
    fireEvent.click(box());
    fireEvent.change(await screen.findByLabelText("Minutes"), { target: { value: "45" } });
    expect(said).toHaveBeenLastCalledWith("10:45");
    expect(screen.queryByRole("grid")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(said).toHaveBeenLastCalledWith("");
    expect(box()).toHaveTextContent("Choose a time");
    unmount();
    render(<Box type="time" value="10:30" required />);
    fireEvent.click(box());
    await screen.findByLabelText("Hour");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});
