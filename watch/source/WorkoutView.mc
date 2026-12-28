import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.WatchUi;

//! The screen. While resting: the time left, big, inside a ring that empties with it, and under it
//! the set that comes next. Otherwise the set to do now and the exercise after it. The time left
//! stays in sight on every other page too.
class WorkoutView extends WatchUi.View {
    // The phone app's colours (src/theme.ts).
    private const BLUE = 0x0A84FF;
    private const GREEN = 0x30D158;
    private const MUTED = 0x8E8E93;
    private const TRACK = 0x2C2C2E;
    private const WHITE = 0xFFFFFF;

    private const CENTER = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

    private var _timer as TimerModel;
    private var _workout as WorkoutModel;
    private var _session as Session;
    private var _link as PhoneLink;

    function initialize(timer as TimerModel, workout as WorkoutModel, session as Session, link as PhoneLink) {
        View.initialize();
        _timer = timer;
        _workout = workout;
        _session = session;
        _link = link;
    }

    function onUpdate(dc as Dc) as Void {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        dc.setColor(WHITE, Graphics.COLOR_BLACK);
        dc.clear();

        var running = _timer.phase == TimerModel.PHASE_RUNNING;
        if (_link.outdated) {
            timeOfDay(dc);
            message(dc, "Update", "Install the new FreeFit watch app");
        } else if (running && !_timer.rest) {
            timeOfDay(dc);
            counting(dc);
            write(dc, 0.76, Graphics.FONT_TINY, MUTED, _timer.name);
        } else if (_workout.size() > 0) {
            workout(dc);
        } else if (running) {
            timeOfDay(dc);
            counting(dc);
        } else if (_timer.phase == TimerModel.PHASE_DONE) {
            timeOfDay(dc);
            ring(dc, GREEN, 1.0);
            message(dc, "Go!", _timer.doneText);
        } else {
            timeOfDay(dc);
            message(dc, "FreeFit", _link.linked ? "Tick a set to start the rest" : "Open FreeFit on the phone");
        }
    }

    // ------------------------------------------------------------------ pages

    private function workout(dc as Dc) as Void {
        var looking = _session.looking();
        var next = _workout.next();
        if (looking >= 0) {
            exercise(dc, looking, true);
        } else if (_session.resting()) {
            timeOfDay(dc);
            counting(dc);
            afterRest(dc, next);
        } else if (next >= 0) {
            exercise(dc, next, false);
        } else {
            timeOfDay(dc);
            ring(dc, GREEN, 1.0);
            message(dc, "All done", "Finish the workout on the phone");
        }
    }

    //! The running step: what it is, the time left and the ring.
    private function counting(dc as Dc) as Void {
        var now = System.getTimer();
        var color = _timer.kind() == TimerModel.KIND_WORK ? GREEN : BLUE;
        var withNext = _timer.rest && _workout.size() > 0;
        ring(dc, color, _timer.leftFraction(now));
        write(dc, withNext ? 0.235 : 0.29, withNext ? Graphics.FONT_TINY : Graphics.FONT_SMALL, color, _timer.label());
        var left = clock(_timer.leftSeconds(now));
        write(dc, withNext ? 0.42 : 0.52, biggest(dc, left), WHITE, left);
    }

    //! Under the countdown: the set to get ready for.
    private function afterRest(dc as Dc, e as Number) as Void {
        var down = 0.0;
        if (e < 0) {
            write(dc, 0.66, Graphics.FONT_TINY, WHITE, "That was the last set");
        } else {
            var name = _workout.name(e);
            if (dc.getTextWidthInPixels(name, Graphics.FONT_TINY) <= chord(dc, 0.625)) {
                write(dc, 0.625, Graphics.FONT_TINY, WHITE, name);
            } else {
                // On two small lines; the rest makes room.
                down = 0.02;
                var font = Graphics.FONT_XTINY;
                var fitted = Graphics.fitTextToArea(name, font, chord(dc, 0.68), dc.getFontHeight(font) * 2 + 4, true);
                lines(dc, 0.5, 0.63, font, fitted == null ? name : fitted);
            }
            write(dc, 0.725 + down, Graphics.FONT_TINY, WHITE, _workout.setText(e, _workout.setTurn(e)));
        }
        if (_session.canUndo()) {
            write(dc, 0.82 + down, Graphics.FONT_XTINY, BLUE, "Back = undo");
        } else if (e >= 0) {
            write(dc, 0.82 + down, Graphics.FONT_XTINY, MUTED, setOf(e));
        }
    }

    //! One exercise: the set whose turn it is, and below it what follows (or, while looking
    //! around, where in the workout this is).
    private function exercise(dc as Dc, e as Number, looking as Boolean) as Void {
        status(dc);
        var i = _workout.setTurn(e);
        title(dc, 0.30, _workout.name(e));
        if (i >= 0) {
            var text = _workout.setText(e, i);
            var font = dc.getTextWidthInPixels(text, Graphics.FONT_LARGE) < dc.getWidth() * 0.84 ? Graphics.FONT_LARGE : Graphics.FONT_MEDIUM;
            write(dc, 0.495, font, WHITE, text);
            write(dc, 0.62, Graphics.FONT_TINY, BLUE, setOf(e));
            buttonHint(dc, _workout.setSeconds(e, i) > 0);
        } else {
            write(dc, 0.495, Graphics.FONT_LARGE, GREEN, "Done");
            write(dc, 0.62, Graphics.FONT_TINY, MUTED, _workout.setCount(e) + " sets");
        }

        if (looking) {
            write(dc, 0.78, Graphics.FONT_XTINY, MUTED, "Exercise " + (e + 1) + " of " + _workout.size());
            return;
        }
        var after = _workout.following(e);
        if (after >= 0) {
            write(dc, 0.755, Graphics.FONT_XTINY, MUTED, "Next: " + _workout.name(after));
            write(dc, 0.835, Graphics.FONT_XTINY, MUTED, _workout.setText(after, _workout.setTurn(after)));
        }
    }

    //! Above an exercise: the rest still running, or that it is over, or the time of day.
    private function status(dc as Dc) as Void {
        if (_session.resting()) {
            var now = System.getTimer();
            ring(dc, BLUE, _timer.leftFraction(now));
            write(dc, 0.14, Graphics.FONT_SMALL, BLUE, clock(_timer.leftSeconds(now)));
        } else if (_timer.phase == TimerModel.PHASE_DONE && _timer.rest) {
            ring(dc, GREEN, 1.0);
            write(dc, 0.14, Graphics.FONT_SMALL, GREEN, "Go!");
        } else {
            timeOfDay(dc);
        }
    }

    // ------------------------------------------------------------------ pieces

    private function message(dc as Dc, heading as String, detail as String) as Void {
        write(dc, 0.40, Graphics.FONT_LARGE, WHITE, heading);
        var width = (dc.getWidth() * 0.74).toNumber();
        var height = (dc.getHeight() * 0.26).toNumber();
        var fitted = Graphics.fitTextToArea(detail, Graphics.FONT_TINY, width, height, true);
        write(dc, 0.62, Graphics.FONT_TINY, MUTED, fitted == null ? detail : fitted);
    }

    //! An exercise's name, on two lines in the largest font it fits in if one line is too short.
    //! Narrower than the screen is there: the upper button's hint sits beside it.
    private function title(dc as Dc, at as Float, text as String) as Void {
        var width = (dc.getWidth() * 0.62).toNumber();
        if (dc.getTextWidthInPixels(text, Graphics.FONT_SMALL) <= width) {
            write(dc, at, Graphics.FONT_SMALL, WHITE, text);
            return;
        }
        // A little to the left, so that two lines can be wider.
        width = (dc.getWidth() * 0.70).toNumber();
        var font = Graphics.FONT_TINY;
        var fitted = Graphics.fitTextToArea(text, font, width, dc.getFontHeight(font) * 2 + 4, false);
        if (fitted == null) {
            font = Graphics.FONT_XTINY;
            fitted = Graphics.fitTextToArea(text, font, width, dc.getFontHeight(font) * 2 + 4, true);
        }
        lines(dc, 0.47, at, font, fitted == null ? text : fitted);
    }

    //! Text that was already cut and wrapped to fit, centred on a point of the screen.
    private function lines(dc as Dc, across as Float, at as Float, font as FontDefinition, text as String) as Void {
        dc.setColor(WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText((dc.getWidth() * across).toNumber(), (dc.getHeight() * at).toNumber(), font, text, CENTER);
    }

    //! Beside the upper button: what it does, a tick or (for a timed set) starting its clock.
    private function buttonHint(dc as Dc, timed as Boolean) as Void {
        var x = (dc.getWidth() * 0.875).toNumber();
        var y = (dc.getHeight() * 0.315).toNumber();
        dc.setColor(GREEN, Graphics.COLOR_TRANSPARENT);
        if (timed) {
            dc.fillPolygon([[x - 7, y - 10], [x + 10, y], [x - 7, y + 10]] as Array<Graphics.Point2D>);
            return;
        }
        dc.setPenWidth(5);
        dc.drawLine(x - 10, y, x - 3, y + 8);
        dc.drawLine(x - 3, y + 8, x + 10, y - 8);
        dc.setPenWidth(1);
    }

    //! "Set 2 of 4"
    private function setOf(e as Number) as String {
        return "Set " + (_workout.setTurn(e) + 1) + " of " + _workout.setCount(e);
    }

    //! A line of text centred at a fraction of the height, cut to what the round screen shows there.
    private function write(dc as Dc, at as Float, font as FontDefinition, color as ColorType, text as String) as Void {
        if (text.length() == 0) {
            return;
        }
        var line = text;
        if (text.find("\n") == null && !isDigits(text)) {
            var fitted = Graphics.fitTextToArea(text, font, chord(dc, at), dc.getFontHeight(font) + 2, true);
            line = fitted == null ? text : fitted;
        }
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.drawText(dc.getWidth() / 2, (dc.getHeight() * at).toNumber(), font, line, CENTER);
    }

    //! The usable width of a round screen at this height, inside the ring.
    private function chord(dc as Dc, at as Float) as Number {
        var off = (at - 0.5) * 2;
        return (dc.getWidth() * 0.9 * Math.sqrt(1 - off * off)).toNumber() - 16;
    }

    private function isDigits(text as String) as Boolean {
        return text.find(":") != null && text.length() <= 6;
    }

    //! What is left of the step, emptying clockwise from the top.
    private function ring(dc as Dc, color as ColorType, fraction as Float) as Void {
        var x = dc.getWidth() / 2;
        var y = dc.getHeight() / 2;
        var pen = dc.getWidth() / 28;
        var radius = x - pen / 2 - 2;
        dc.setPenWidth(pen);
        dc.setColor(TRACK, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(x, y, radius);
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        var degrees = (fraction * 360).toNumber();
        if (degrees >= 360) {
            dc.drawCircle(x, y, radius);
        } else if (degrees > 0) {
            // Ends at the top (90 degrees), so the gap opens clockwise from there.
            dc.drawArc(x, y, radius, Graphics.ARC_COUNTER_CLOCKWISE, 90, 90 + degrees);
        }
        dc.setPenWidth(1);
    }

    //! The largest number font this fits in.
    private function biggest(dc as Dc, text as String) as FontDefinition {
        var fonts = [Graphics.FONT_NUMBER_THAI_HOT, Graphics.FONT_NUMBER_HOT, Graphics.FONT_NUMBER_MEDIUM];
        for (var i = 0; i < fonts.size(); i++) {
            if (dc.getTextWidthInPixels(text, fonts[i]) < dc.getWidth() * 0.8) {
                return fonts[i];
            }
        }
        return Graphics.FONT_NUMBER_MILD;
    }

    private function clock(seconds as Number) as String {
        return (seconds / 60).format("%d") + ":" + (seconds % 60).format("%02d");
    }

    //! The watch face is out of sight while this is open.
    private function timeOfDay(dc as Dc) as Void {
        var now = System.getClockTime();
        var hour = now.hour;
        if (!System.getDeviceSettings().is24Hour) {
            hour = hour % 12 == 0 ? 12 : hour % 12;
        }
        write(dc, 0.14, Graphics.FONT_XTINY, MUTED, hour.format("%d") + ":" + now.min.format("%02d"));
    }
}
