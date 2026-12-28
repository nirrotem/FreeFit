import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.WatchUi;

//! The one screen: the time left, big, inside a ring that empties with it.
class TimerView extends WatchUi.View {
    // The phone app's colours (src/theme.ts).
    private const BLUE = 0x0A84FF;
    private const GREEN = 0x30D158;
    private const MUTED = 0x8E8E93;
    private const TRACK = 0x2C2C2E;

    private const CENTER = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

    private var _model as TimerModel;
    private var _link as PhoneLink;

    function initialize(model as TimerModel, link as PhoneLink) {
        View.initialize();
        _model = model;
        _link = link;
    }

    function onUpdate(dc as Dc) as Void {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        // The watch face is out of sight while this is open.
        write(dc, 0.14, Graphics.FONT_XTINY, MUTED, timeOfDay());

        if (_link.outdated) {
            message(dc, "Update needed", "Install the new FreeFit watch app");
        } else if (_model.phase == TimerModel.PHASE_RUNNING) {
            running(dc);
        } else if (_model.phase == TimerModel.PHASE_DONE) {
            ring(dc, GREEN, 1.0);
            message(dc, "Go!", _model.doneText);
        } else if (_link.linked) {
            message(dc, "FreeFit", "Tick a set on the phone to start the rest");
        } else {
            message(dc, "FreeFit", "Open FreeFit on the phone");
        }
    }

    private function running(dc as Dc) as Void {
        var now = System.getTimer();
        var color = _model.kind() == TimerModel.KIND_WORK ? GREEN : BLUE;
        ring(dc, color, _model.leftFraction(now));
        write(dc, 0.29, Graphics.FONT_SMALL, color, _model.label());
        var left = clock(_model.leftSeconds(now));
        write(dc, 0.52, biggest(dc, left), Graphics.COLOR_WHITE, left);
        write(dc, 0.76, Graphics.FONT_TINY, MUTED, _model.name);
    }

    private function message(dc as Dc, title as String, detail as String) as Void {
        write(dc, 0.40, Graphics.FONT_LARGE, Graphics.COLOR_WHITE, title);
        var width = (dc.getWidth() * 0.74).toNumber();
        var height = (dc.getHeight() * 0.26).toNumber();
        var fitted = Graphics.fitTextToArea(detail, Graphics.FONT_TINY, width, height, true);
        write(dc, 0.62, Graphics.FONT_TINY, MUTED, fitted == null ? detail : fitted);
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

    private function timeOfDay() as String {
        var now = System.getClockTime();
        var hour = now.hour;
        if (!System.getDeviceSettings().is24Hour) {
            hour = hour % 12 == 0 ? 12 : hour % 12;
        }
        return hour.format("%d") + ":" + now.min.format("%02d");
    }
}
