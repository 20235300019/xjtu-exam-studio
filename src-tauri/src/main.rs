// Windows 发行版隐藏控制台黑框
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    xjtu_exam_studio_lib::run()
}
