/// Clamp `value` into the inclusive range `[min, max]`.
/// Demo tests cover a value below `min`, a value above `max`, and a value
/// inside the range. They do not cover the case where `min` equals `max`.
pub fn clamp_i32(value: i32, min: i32, max: i32) -> i32 {
    if min == max {
        return min;
    }
    if value < min {
        return min;
    }
    if value > max {
        return max;
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_min_when_value_is_below() {
        assert_eq!(clamp_i32(-4, 0, 10), 0);
    }

    #[test]
    fn returns_max_when_value_is_above() {
        assert_eq!(clamp_i32(15, 0, 10), 10);
    }

    #[test]
    fn returns_value_when_inside_range() {
        assert_eq!(clamp_i32(6, 0, 10), 6);
    }
}
